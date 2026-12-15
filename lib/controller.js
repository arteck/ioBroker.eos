'use strict';

const {activeInstructions} = require('./plan');
const {configuredGroups} = require('./eosDevices');
const {EosReadings} = require('./eosReadings');

/**
 *
 * @param config - Configuration to use.
 */
function validateConfig(config) {
    for (const [name, min] of [['pollInterval', 5], ['requestTimeout', 1], ['maxPlanAge', 1], ['maxMeasurementAge', 1]]) {
        if (!Number.isInteger(config[name]) || config[name] < min || config[name] > 2147483) {
            throw new Error(`${name} must be an integer between ${min} and 2147483 seconds`);
        }
    }
    if (!Array.isArray(config.measurements) || !Array.isArray(config.devices)) {
        throw new Error('Measurement and device mappings must be arrays');
    }
    const keys = new Set();
    for (const mapping of config.measurements) {
        if (!mapping || typeof mapping.stateId !== 'string' ||
            typeof mapping.key !== 'string' || !mapping.key ||
            typeof mapping.factor !== 'number' || !Number.isFinite(mapping.factor)) {
            throw new Error('Each measurement needs a state ID (or an empty string), EOS key and numeric factor');
        }
        if (keys.has(mapping.key)) {
            throw new Error(`Duplicate measurement key: ${mapping.key}`);
        }
        keys.add(mapping.key);
    }
    const resources = new Set();
    const outputs = new Set();
    for (const mapping of config.devices) {
        if (mapping.enabled != null && typeof mapping.enabled !== 'boolean') {
            throw new Error('Device control enablement must be a boolean');
        }
        for (const field of ['factorScale', 'factorOffset']) {
            if (mapping[field] !== undefined &&
                (typeof mapping[field] !== 'number' || !Number.isFinite(mapping[field]))) {
                throw new Error(`${field} must be a finite number`);
            }
        }
        if (typeof mapping.resourceId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(mapping.resourceId) ||
            typeof mapping.modeState !== 'string' || !mapping.modeState) {
            throw new Error('Each device needs a resource ID containing only letters, digits, _ or - and a mode state');
        }
        if (resources.has(mapping.resourceId)) {
            throw new Error(`Duplicate resource: ${mapping.resourceId}`);
        }
        resources.add(mapping.resourceId);
        for (const id of [mapping.modeState, mapping.factorState, mapping.thresholdState].filter(Boolean)) {
            if (outputs.has(id)) {
                throw new Error(`Output state is mapped more than once: ${id}`);
            }
            outputs.add(id);
        }
        let modes;
        try {
            modes = JSON.parse(mapping.modes);
        } catch {
            throw new Error(`Invalid mode mapping JSON for ${mapping.resourceId}`);
        }
        if (!modes || typeof modes !== 'object' || Array.isArray(modes) || !Object.keys(modes).length ||
            Object.values(modes).some(value => !['boolean', 'string', 'number'].includes(typeof value) ||
                (typeof value === 'number' && !Number.isFinite(value)))) {
            throw new Error(`Mode mapping for ${mapping.resourceId} must be a non-empty object of scalar values`);
        }
        mapping.parsedModes = modes;
    }
    for (const mapping of config.measurements) {
        if (outputs.has(mapping.stateId)) {
            throw new Error(`Measurement state is also a device output: ${mapping.stateId}`);
        }
    }
}

/**
 *
 */
class Controller {
    /**
     *
     * @param adapter - ioBroker adapter instance.
     * @param client - EOS API client.
     * @param config - Configuration to use.
     * @param clock - Function returning the current time in milliseconds.
     */
    constructor(adapter, client, config, clock = Date.now) {
        this.adapter = adapter;
        this.client = client;
        this.config = config;
        this.clock = clock;
        this.stopping = false;
        this.controlBlocked = false;
        this.commands = new Map();
        this.nextDeviceDiscovery = 0;
        this.nextWarningsFetch = 0;
        this.warningsPlanId = null;
        this.discoveredDevices = [];
        this.deviceMeasurementKeys = [];
        this.nextReadingsRefresh = 0;
        this.readingsRefresh = null;
        this.readings = new EosReadings(adapter, client, config, () => this.clock(), () => this.stopping);
        validateConfig(config);
        if (config.controlEnabled && config.devices.some(device => device.enabled !== true)) {
            adapter.log.warn('Device mappings without explicit per-device enablement are not controlled. Review and enable each device in Admin.');
        }
    }

    /**
     *
     */
    async createStates() {
        for (const id of ['info', 'plan', 'devices']) {
            await this.adapter.setObjectNotExistsAsync(id, {type: 'channel', common: {name: id}, native: {}});
        }
        const states = {
            'info.lastError': ['Last error', 'string', 'text'],
            'info.lastUpdate': ['Last successful update', 'string', 'date'],
            'info.controlBlocked': ['Device control blocked after EOS configuration change', 'boolean', 'indicator'],
            'info.controlBaseline': ['EOS plan at configuration change', 'string', 'json'],
            'info.deviceDiscoveryError': ['Last EOS device discovery error', 'string', 'text'],
            'info.deviceDiscoveryUpdated': ['Last successful EOS device discovery', 'string', 'date'],
            'plan.valid': ['Plan valid', 'boolean', 'indicator'],
            'plan.generatedAt': ['Plan generated at', 'string', 'date'],
            'plan.validUntil': ['Plan valid until', 'string', 'date'],
            'plan.raw': ['EOS plan', 'string', 'json'],
            'plan.thermalRaw': ['EOS thermal plan', 'string', 'json'],
            'plan.warnings': ['EOS optimization warnings with plan ID', 'string', 'json'],
            'plan.warningsError': ['Last EOS optimization warnings retrieval error', 'string', 'text'],
            'plan.warningsUpdated': ['Last successful EOS warnings retrieval', 'string', 'date'],
        };
        for (const device of this.config.devices) {
            const base = `devices.${device.resourceId}`;
            await this.adapter.setObjectNotExistsAsync(base, {
                type: 'device', common: {name: device.resourceId}, native: {},
            });
            states[`${base}.active`] = ['Instruction active', 'boolean', 'indicator'];
            states[`${base}.mode`] = ['EOS operation mode', 'string', 'text'];
            states[`${base}.factor`] = ['EOS operation mode factor', 'number', 'value'];
            states[`${base}.schedule`] = ['Upcoming EOS instructions', 'string', 'json'];
            states[`${base}.nextExecution`] = ['Next planned execution', 'string', 'date'];
            states[`${base}.nextMode`] = ['Next planned EOS mode', 'string', 'text'];
            states[`${base}.nextFactor`] = ['Next planned EOS mode factor', 'number', 'value'];
            states[`${base}.nextThreshold`] = ['Next planned peak-shaving threshold', 'number', 'value'];
            states[`${base}.lastCommand`] = ['Last device command', 'string', 'json'];
            states[`${base}.confirmed`] = ['Last command confirmed by ioBroker states', 'boolean', 'indicator'];
            states[`${base}.pending`] = ['Device command awaiting confirmation', 'boolean', 'indicator'];
        }
        for (const [id, [name, type, role]] of Object.entries(states)) {
            await this.adapter.setObjectNotExistsAsync(id, {
                type: 'state', common: {name, type, role, read: true, write: false}, native: {},
            });
        }
        await this.readings.createStates();
        await this.adapter.setStateAsync('info.connection', false, true);
        const blocked = await this.adapter.getStateAsync('info.controlBlocked');
        this.controlBlocked = blocked?.val === true;
        if (!blocked) {
            await this.adapter.setStateAsync('info.controlBlocked', false, true);
        }
        await this.invalidate();
    }

    /**
     *
     */
    async discoverDevices() {
        const groups = configuredGroups(await this.client.configuration());
        const devices = groups.flatMap(group => group.entries.map(([id, settings]) => ({id, type: group.key, settings})));
        for (const {id} of devices) {
            if (!/^[A-Za-z0-9_-]+$/.test(id)) {
                throw new Error(`EOS device ID cannot be represented safely in ioBroker: ${id}`);
            }
        }
        if (this.stopping) {
            return;
        }
        const oldStates = await this.adapter.getStatesAsync('devices.*.present');
        const current = new Set(devices.map(device => `devices.${device.id}.present`));
        for (const {id, type, settings} of devices) {
            if (this.stopping) {
                return;
            }
            const base = `devices.${id}`;
            await this.adapter.setObjectNotExistsAsync(base, {
                type: 'device', common: {name: id}, native: {},
            });
            for (const [name, description, stateType, role] of [
                ['type', 'EOS device type', 'string', 'text'],
                ['present', 'Present in last EOS device discovery', 'boolean', 'indicator'],
                ['settings', 'Selected effective EOS device settings', 'string', 'json'],
                ['plan', 'Last valid EOS plan instructions for this device', 'string', 'json'],
                ['schedule', 'Upcoming EOS instructions for this device', 'string', 'json'],
                ['nextExecution', 'Next planned execution', 'string', 'date'],
                ['nextMode', 'Next planned EOS mode', 'string', 'text'],
                ['nextFactor', 'Next planned EOS mode factor', 'number', 'value'],
                ['nextThreshold', 'Next planned peak-shaving threshold', 'number', 'value'],
            ]) {
                await this.adapter.setObjectNotExistsAsync(`${base}.${name}`, {
                    type: 'state', common: {name: description, type: stateType, role, read: true, write: false},
                    native: {},
                });
            }
            await this.adapter.setStateAsync(`${base}.type`, type, true);
            await this.adapter.setStateAsync(`${base}.present`, true, true);
            const fields = ['device_id', 'battery_id', 'kind', 'effective_nominal_capacity_wh',
                'effective_nominal_power_w', 'effective_max_power_w', 'effective_max_ac_charge_power_w'];
            const selected = Object.fromEntries(fields.filter(field => Object.hasOwn(settings, field))
                .map(field => [field, settings[field]]));
            await this.adapter.setStateAsync(`${base}.settings`, JSON.stringify(selected), true);
        }
        for (const fullId of Object.keys(oldStates || {})) {
            const prefix = `${this.adapter.namespace}.`;
            if (!fullId.startsWith(prefix)) {
                throw new Error(`Unexpected state returned by device discovery: ${fullId}`);
            }
            const id = fullId.slice(prefix.length);
            if (/^devices\.[A-Za-z0-9_-]+\.present$/.test(id) && !current.has(id)) {
                await this.adapter.setStateAsync(id, false, true);
            }
        }
        await this.adapter.setStateAsync('info.deviceDiscoveryUpdated', new Date(this.clock()).toISOString(), true);
        await this.adapter.setStateAsync('info.deviceDiscoveryError', '', true);
        this.discoveredDevices = devices.map(device => device.id);
        this.deviceMeasurementKeys = devices.map(({id, type, settings}) => ({
            id, socKey: ['batteries', 'electric_vehicles'].includes(type) ? `${id}-soc-factor` : null,
            measurementKeys: Array.isArray(settings.measurement_keys) ?
                settings.measurement_keys.filter(key => typeof key === 'string') : [],
        }));
    }

    /**
     *
     * @param plan - EOS energy management plan.
     */
    async publishDevicePlans(plan) {
        for (const id of this.discoveredDevices) {
            if (this.stopping) {
                return;
            }
            const instructions = plan.instructions.filter(instruction => instruction.resource_id === id);
            const ordered = [...instructions].sort((a, b) => Date.parse(a.execution_time) - Date.parse(b.execution_time));
            const upcoming = ordered.filter(instruction => Date.parse(instruction.execution_time) >= this.clock());
            const next = upcoming[0] || null;
            await this.adapter.setStateAsync(`devices.${id}.plan`, JSON.stringify({
                id: plan.id, generated_at: plan.generated_at, valid_until: plan.valid_until ?? null,
                instructions,
            }), true);
            await this.adapter.setStateAsync(`devices.${id}.schedule`, JSON.stringify(instructions.map(instruction => ({
                execution_time: instruction.execution_time,
                type: instruction.type,
                operation_mode_id: instruction.operation_mode_id,
                operation_mode_factor: instruction.operation_mode_factor,
                peak_shaving_threshold_w: instruction.peak_shaving_threshold_w ?? null,
            }))), true);
            await this.adapter.setStateAsync(`devices.${id}.nextExecution`, next?.execution_time || '', true);
            await this.adapter.setStateAsync(`devices.${id}.nextMode`, next?.operation_mode_id || '', true);
            await this.adapter.setStateAsync(`devices.${id}.nextFactor`, next?.operation_mode_factor ?? 0, true);
            await this.adapter.setStateAsync(`devices.${id}.nextThreshold`,
                next?.peak_shaving_threshold_w ?? 0, true);
        }
    }

    /**
     *
     * @param plan - EOS energy management plan.
     */
    async publishWarnings(plan) {
        if (this.warningsPlanId === plan.id && this.clock() < this.nextWarningsFetch) {
            return;
        }
        this.warningsPlanId = plan.id;
        this.nextWarningsFetch = this.clock() + 60000;
        try {
            if (typeof plan.id !== 'string' || !plan.id) {
                throw new Error('EOS plan has no ID for matching optimization warnings');
            }
            const solution = await this.client.optimizationDetails();
            if (solution?.energy_management_plan_id !== plan.id) {
                throw new Error('EOS optimization details do not match the current plan');
            }
            if (!Array.isArray(solution.warnings) || solution.warnings.some(warning =>
                !warning || typeof warning.code !== 'string' || typeof warning.message !== 'string' ||
                !Array.isArray(warning.devices) || warning.devices.some(id => typeof id !== 'string'))) {
                throw new Error('EOS returned invalid optimization warnings');
            }
            if (this.stopping) {
                return;
            }
            await this.adapter.setStateAsync('plan.warnings', JSON.stringify({
                planId: plan.id, generatedAt: solution.generated_at,
                warnings: solution.warnings.map(({code, message, devices}) => ({code, message, devices})),
            }), true);
            for (const warning of solution.warnings) {
                this.adapter.log.warn(`EOS plan ${plan.id}: ${warning.code}: ${warning.message}`);
            }
            await this.adapter.setStateAsync('plan.warningsUpdated', new Date(this.clock()).toISOString(), true);
            await this.adapter.setStateAsync('plan.warningsError', '', true);
        } catch (error) {
            if (!this.stopping) {
                const message = error instanceof Error ? error.message : String(error);
                this.adapter.log.warn(`EOS warnings unavailable: ${message}`);
                await this.adapter.setStateAsync('plan.warningsError', message, true);
            }
        }
    }

    /**
     *
     */
    async blockControl() {
        this.controlBlocked = true;
        await this.adapter.setStateAsync('info.controlBlocked', true, true);
        await this.adapter.setStateAsync('info.controlBaseline', '', true);
        await this.invalidate();
    }

    /**
     *
     */
    async rememberControlBaseline() {
        const plan = await this.client.plan();
        if (typeof plan?.id !== 'string' || typeof plan.generated_at !== 'string') {
            throw new Error('EOS did not return a plan identity for the control lock');
        }
        await this.adapter.setStateAsync('info.controlBaseline', JSON.stringify({
            id: plan.id, generated_at: plan.generated_at,
        }), true);
    }

    /**
     *
     */
    async resumeControl() {
        if (!this.controlBlocked) {
            throw new Error('Device control is not blocked');
        }
        const plan = await this.client.plan();
        activeInstructions(plan, this.clock(), this.config.maxPlanAge);
        const saved = await this.adapter.getStateAsync('info.controlBaseline');
        if (!saved?.val) {
            await this.rememberControlBaseline();
            throw new Error('Plan baseline recorded; wait for another EOS plan before resuming control');
        }
        const baseline = JSON.parse(saved.val);
        if (typeof plan.id !== 'string' || typeof plan.generated_at !== 'string' ||
            (plan.id === baseline.id && plan.generated_at === baseline.generated_at)) {
            throw new Error('Wait for a new EOS plan and review it before resuming control');
        }
        await this.adapter.setStateAsync('info.controlBlocked', false, true);
        this.controlBlocked = false;
    }

    /**
     *
     */
    async invalidate() {
        await this.adapter.setStateAsync('plan.valid', false, true);
        for (const device of this.config.devices) {
            await this.adapter.setStateAsync(`devices.${device.resourceId}.active`, false, true);
            await this.adapter.setStateAsync(`devices.${device.resourceId}.confirmed`, false, true);
            await this.adapter.setStateAsync(`devices.${device.resourceId}.pending`, false, true);
        }
    }

    /**
     *
     */
    async publishMeasurements() {
        for (const mapping of this.config.measurements) {
            if (!mapping.stateId) {
                continue;
            }
            if (this.stopping) {
                return;
            }
            const state = await this.adapter.getForeignStateAsync(mapping.stateId);
            const now = this.clock();
            if (!state || typeof state.val !== 'number' || !Number.isFinite(state.val) ||
                !Number.isFinite(state.ts) || state.ts > now ||
                (state.q != null && state.q !== 0)) {
                throw new Error(`Measurement ${mapping.stateId} is missing, invalid, has invalid quality or a future timestamp`);
            }
            const value = state.val * mapping.factor;
            if (!Number.isFinite(value)) {
                throw new Error(`Converted measurement ${mapping.stateId} is invalid`);
            }
            if (this.stopping) {
                return;
            }
            await this.client.measurement(mapping.key, value, this.clock());
        }
    }

    /**
     *
     * @param instructions - Active instructions indexed by resource ID.
     */
    async prepareCommands(instructions) {
        const commands = [];
        for (const device of this.config.devices) {
            if (device.enabled !== true) {
                continue;
            }
            const instruction = instructions.get(device.resourceId);
            if (!instruction) {
                continue;
            }
            if (!Object.hasOwn(device.parsedModes, instruction.operation_mode_id)) {
                throw new Error(`Mode ${instruction.operation_mode_id} is not mapped for ${device.resourceId}`);
            }
            if (!device.factorState) {
                throw new Error(`Operation factor is not mapped for ${device.resourceId}`);
            }
            if (instruction.peak_shaving_threshold_w != null && !device.thresholdState) {
                throw new Error(`Peak shaving threshold is not mapped for ${device.resourceId}`);
            }
            if (device.thresholdState && instruction.peak_shaving_threshold_w == null) {
                throw new Error(`No reset value is defined for the peak shaving threshold of ${device.resourceId}`);
            }
            const writes = [];
            if (device.factorState) {
                const factor = instruction.operation_mode_factor * (device.factorScale ?? 1) + (device.factorOffset ?? 0);
                if (!Number.isFinite(factor)) {
                    throw new Error(`Converted operation factor for ${device.resourceId} is invalid`);
                }
                writes.push([device.factorState, factor]);
            }
            if (instruction.peak_shaving_threshold_w != null) {
                writes.push([device.thresholdState, instruction.peak_shaving_threshold_w]);
            }
            writes.push([device.modeState, device.parsedModes[instruction.operation_mode_id]]);
            for (const [id, value] of writes) {
                const object = await this.adapter.getForeignObjectAsync(id);
                if (!object || object.type !== 'state' || !object.common.write || object.common.type !== typeof value) {
                    throw new Error(`Target ${id} is missing, not writable, or has an incompatible type`);
                }
                if (typeof value === 'number' &&
                    ((typeof object.common.min === 'number' && value < object.common.min) ||
                     (typeof object.common.max === 'number' && value > object.common.max))) {
                    throw new Error(`Value for ${id} is outside its configured limits`);
                }
                if (object.common.states && Object.keys(object.common.states).length &&
                    !Object.hasOwn(object.common.states, String(value))) {
                    throw new Error(`Value for ${id} is not listed in its configured options`);
                }
            }
            commands.push({device, instruction, writes});
        }
        return commands;
    }

    /**
     *
     * @param commands - Validated device commands to apply.
     * @param plan - EOS energy management plan.
     */
    async applyCommands(commands, plan) {
        for (const {device, instruction, writes} of commands) {
            const sent = {};
            let prerequisitesConfirmed = true;
            for (let index = 0; index < writes.length; index++) {
                const [id, value] = writes[index];
                const isMode = index === writes.length - 1;
                if (isMode && !prerequisitesConfirmed) {
                    break;
                }
                if (this.stopping || this.controlBlocked) {
                    return;
                }
                const current = activeInstructions(plan, this.clock(), this.config.maxPlanAge);
                if (current.get(device.resourceId) !== instruction) {
                    throw new Error(`Active instruction changed for ${device.resourceId} during command execution`);
                }
                let state = await this.adapter.getForeignStateAsync(id);
                if ((!state || state.val !== value || state.ack !== true || (state.q != null && state.q !== 0)) &&
                    this.commands.get(id) !== value) {
                    if (this.stopping || this.controlBlocked ||
                        activeInstructions(plan, this.clock(), this.config.maxPlanAge).get(device.resourceId) !== instruction) {
                        throw new Error(`Active instruction changed for ${device.resourceId} during command execution`);
                    }
                    await this.adapter.setForeignStateAsync(id, value, false);
                    this.commands.set(id, value);
                    sent[id] = value;
                    state = await this.adapter.getForeignStateAsync(id);
                }
                if (!isMode && (!state || state.ack !== true || state.val !== value ||
                    (state.q != null && state.q !== 0))) {
                    prerequisitesConfirmed = false;
                }
            }
            let confirmed = prerequisitesConfirmed;
            for (const [id, value] of writes) {
                const state = await this.adapter.getForeignStateAsync(id);
                if (!state || state.ack !== true || state.val !== value || (state.q != null && state.q !== 0)) {
                    confirmed = false;
                }
            }
            if (Object.keys(sent).length) {
                await this.adapter.setStateAsync(`devices.${device.resourceId}.lastCommand`, JSON.stringify(sent), true);
            }
            await this.adapter.setStateAsync(`devices.${device.resourceId}.confirmed`, confirmed, true);
            await this.adapter.setStateAsync(`devices.${device.resourceId}.pending`, !confirmed, true);
        }
    }

    /**
     *
     */
    async cycle() {
        let validPlan = null;
        try {
            await this.client.health();
            if (this.stopping) {
                return;
            }
            await this.adapter.setStateAsync('info.connection', true, true);
        } catch (error) {
            await this.adapter.setStateAsync('info.connection', false, true);
            await this.fail(error);
            return;
        }
        try {
            await this.publishMeasurements();
            if (this.stopping) {
                return;
            }
            const plan = await this.client.plan();
            if (this.stopping) {
                return;
            }
            const instructions = activeInstructions(plan, this.clock(), this.config.maxPlanAge);
            await this.adapter.setStateAsync('plan.raw', JSON.stringify(plan), true);
            await this.adapter.setStateAsync('plan.generatedAt', plan.generated_at, true);
            await this.adapter.setStateAsync('plan.validUntil', plan.valid_until || '', true);
            validPlan = plan;
            try {
                await this.adapter.setStateAsync('plan.thermalRaw', JSON.stringify(await this.client.thermalPlan()), true);
            } catch (error) {
                await this.adapter.setStateAsync('plan.thermalRaw', '{}', true);
            }
            if (this.config.controlEnabled && this.controlBlocked) {
                throw new Error('Device control is blocked after an EOS configuration change');
            }
            const commands = this.config.controlEnabled ? await this.prepareCommands(instructions) : [];
            for (const device of this.config.devices) {
                const instruction = instructions.get(device.resourceId);
                const base = `devices.${device.resourceId}`;
                await this.adapter.setStateAsync(`${base}.active`, Boolean(instruction), true);
                if (instruction) {
                    await this.adapter.setStateAsync(`${base}.mode`, instruction.operation_mode_id, true);
                    await this.adapter.setStateAsync(`${base}.factor`, instruction.operation_mode_factor, true);
                }
                if (!instruction || !this.config.controlEnabled || device.enabled !== true) {
                    await this.adapter.setStateAsync(`${base}.confirmed`, false, true);
                    await this.adapter.setStateAsync(`${base}.pending`, false, true);
                }
            }
            await this.applyCommands(commands, plan);
            if (this.config.controlEnabled && this.controlBlocked) {
                throw new Error('Device control is blocked after an EOS configuration change');
            }
            activeInstructions(plan, this.clock(), this.config.maxPlanAge);
            await this.adapter.setStateAsync('plan.valid', true, true);
            if (this.config.controlEnabled && this.controlBlocked) {
                throw new Error('Device control is blocked after an EOS configuration change');
            }
            await this.adapter.setStateAsync('info.lastUpdate', new Date(this.clock()).toISOString(), true);
            await this.adapter.setStateAsync('info.lastError', '', true);
        } catch (error) {
            await this.fail(error);
        }
        if (!this.stopping && this.clock() >= this.nextDeviceDiscovery) {
            this.nextDeviceDiscovery = this.clock() + 60000;
            try {
                await this.discoverDevices();
            } catch (error) {
                if (!this.stopping) {
                    const message = error instanceof Error ? error.message : String(error);
                    this.adapter.log.warn(`EOS device discovery failed: ${message}`);
                    await this.adapter.setStateAsync('info.deviceDiscoveryError', message, true);
                }
            }
        }
        if (validPlan && !this.stopping) {
            try {
                await this.publishDevicePlans(validPlan);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.adapter.log.warn(`EOS device plan display failed: ${message}`);
                await this.adapter.setStateAsync('info.deviceDiscoveryError', `Device plan display failed: ${message}`, true);
            }
            await this.publishWarnings(validPlan);
        }
        if (!this.stopping && !this.readingsRefresh && this.clock() >= this.nextReadingsRefresh) {
            this.nextReadingsRefresh = this.clock() + 300000;
            this.readingsRefresh = this.readings.refresh(this.deviceMeasurementKeys)
                .catch(error => this.adapter.log.warn(`EOS readings refresh failed: ${error.message}`))
                .finally(() => {
 this.readingsRefresh = null; 
});
        }
    }

    /**
     *
     * @param error - Failure to report.
     */
    async fail(error) {
        if (this.stopping) {
            return;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.adapter.log.warn(message);
        await this.invalidate();
        await this.adapter.setStateAsync('info.lastError', message, true);
    }
}

module.exports = {Controller, validateConfig};
