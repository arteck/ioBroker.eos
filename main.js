'use strict';

const core = require('@iobroker/adapter-core');
const {EosClient} = require('./lib/eosClient');
const {Controller} = require('./lib/controller');
const {loadConfiguration, updateConfiguration} = require('./lib/eosSettings');
const {validateConfigurationChange} = require('./lib/eosValidation');
const {detectControlCandidates, previewDeviceControl} = require('./lib/controlAssistant');

class Eos extends core.Adapter {
    constructor(options) {
        super({...options, name: 'eos'});
        this.controller = null;
        this.client = null;
        this.timer = null;
        this.unloading = false;
        this.configurationBusy = false;
        this.on('ready', () => this.onReady().catch(error => this.log.error(`Startup failed: ${error.message}`)));
        this.on('message', message => {
            this.onMessage(message).catch(error => this.log.error(`Message handling failed: ${error.message}`));
        });
        this.on('unload', callback => {
            this.unloading = true;
            if (this.controller) {
                this.controller.stopping = true;
            }
            if (this.timer) {
                clearTimeout(this.timer);
            }
            Promise.all([
                this.setObjectNotExistsAsync('info.connection', {
                    type: 'state',
                    common: {
                        name: 'EOS connection',
                        type: 'boolean',
                        role: 'indicator.connected',
                        read: true,
                        write: false,
                    },
                    native: {},
                }).then(() => this.setStateAsync('info.connection', false, true)),
                this.controller ? this.controller.invalidate() : Promise.resolve(),
            ])
                .catch(error => this.log.warn(`Could not update connection state: ${error.message}`))
                .finally(callback);
        });
    }

    async onReady() {
        await this.setObjectNotExistsAsync('info.connection', {
            type: 'state',
            common: {
                name: 'EOS connection',
                type: 'boolean',
                role: 'indicator.connected',
                read: true,
                write: false,
            },
            native: {},
        });
        await this.setStateAsync('info.connection', false, true);
        await this.setObjectNotExistsAsync('plan.valid', {
            type: 'state',
            common: {name: 'Plan valid', type: 'boolean', role: 'indicator', read: true, write: false},
            native: {},
        });
        await this.setStateAsync('plan.valid', false, true);
        this.client = new EosClient(this.config.eosUrl, this.config.requestTimeout);
        this.controller = new Controller(this, this.client, this.config);
        await this.controller.createStates();
        await this.poll();
    }

    async onMessage(message) {
        if (!message || !['importMeasurementKeys', 'getEosConfiguration', 'updateEosConfiguration',
            'resumeDeviceControl', 'loadEosConfiguration', 'validateEosConfiguration',
            'detectControlCandidates', 'previewDeviceControl', 'getControlState', 'getControlModes'].includes(message.command) || !message.callback) {
            return;
        }
        try {
            if (message.command === 'loadEosConfiguration') {
                const eosUrl = message.message?.eosUrl;
                const requestTimeout = Number(message.message?.requestTimeout ?? 10);
                if (typeof eosUrl !== 'string' || !eosUrl.trim()) {
                    throw new Error('EOS API URL is required');
                }
                if (!Number.isFinite(requestTimeout) || requestTimeout < 1) {
                    throw new Error('Request timeout must be at least 1 second');
                }
                const adminClient = new EosClient(eosUrl, requestTimeout);
                const result = {config: await adminClient.configuration()};
                this.sendTo(message.from, message.command, result, message.callback);
                return;
            }
            if (!this.client) {
                throw new Error('Adapter is not ready; save the connection settings and start the instance');
            }
            let result;
            if (message.command === 'importMeasurementKeys') {
                result = {keys: await this.client.measurementKeys()};
            } else if (message.command === 'detectControlCandidates') {
                result = {controls: await detectControlCandidates(this, message.message?.root)};
            } else if (message.command === 'previewDeviceControl') {
                result = {...await previewDeviceControl(this, this.client, this.config, message.message?.mapping),
                    eosUrl: this.client.baseUrl};
            } else if (message.command === 'getControlModes') {
                const id = message.message?.resourceId;
                if (typeof id !== 'string' || !id) {
                    throw new Error('EOS resource ID is required');
                }
                const plan = await this.client.plan();
                if (!plan || typeof plan !== 'object' || !('instructions' in plan) ||
                    !Array.isArray(plan.instructions)) {
                    throw new Error('EOS plan has no instruction list');
                }
                result = {modes: [...new Set(plan.instructions.filter(item => item?.resource_id === id &&
                    typeof item.operation_mode_id === 'string').map(item => item.operation_mode_id))],
                generatedAt: 'generated_at' in plan ? plan.generated_at : null, eosUrl: this.client.baseUrl};
            } else if (message.command === 'getControlState') {
                const id = message.message?.id;
                if (typeof id !== 'string' || !id) {
                    throw new Error('Select a state');
                }
                const object = await this.getForeignObjectAsync(id);
                if (!object || object.type !== 'state' || !object.common.write) {
                    throw new Error(`Target ${id} is not a writable state`);
                }
                const {name, type, role, unit, min, max, states} = object.common;
                result = {common: {name, type, role, unit, min, max, states}};
            } else if (message.command === 'getEosConfiguration') {
                result = {...await loadConfiguration(this.client), controlBlocked: this.controller?.controlBlocked ?? true};
            } else if (message.command === 'validateEosConfiguration') {
                result = await validateConfigurationChange(this.client, message.message);
            } else {
                if (!this.controller) {
                    throw new Error('Device controller is not ready; EOS configuration cannot be changed');
                }
                if (this.configurationBusy) {
                    throw new Error('An EOS configuration operation is already in progress');
                }
                this.configurationBusy = true;
                try {
                    if (message.command === 'resumeDeviceControl') {
                        await this.controller.resumeControl();
                        result = {controlBlocked: false};
                    } else {
                        result = await updateConfiguration(this.client, this.controller, message.message);
                    }
                } finally {
                    this.configurationBusy = false;
                }
            }
            this.sendTo(message.from, message.command, result, message.callback);
        } catch (error) {
            const text = error instanceof Error ? error.message : String(error);
            this.log.warn(`EOS admin request ${message.command} failed: ${text}`);
            this.sendTo(message.from, message.command, {error: text}, message.callback);
        }
    }

    async poll() {
        if (this.unloading || !this.controller) {
            return;
        }
        await this.controller.cycle();
        if (!this.unloading) {
            this.timer = setTimeout(() => {
                this.poll().catch(error => this.log.error(`Polling failed: ${error.message}`));
            }, this.config.pollInterval * 1000);
        }
    }
}

if (require.main !== module) {
    module.exports = options => new Eos(options);
} else {
    new Eos();
}
