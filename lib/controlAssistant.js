'use strict';

const {ChannelDetector} = require('@iobroker/type-detector');
const {activeInstructions} = require('./plan');
const {Controller, validateConfig} = require('./controller');

/**
 * @param adapter - ioBroker adapter.
 * @param root - Explicitly selected device or channel.
 */
async function detectControlCandidates(adapter, root) {
    if (typeof root !== 'string' || !/^[^.*?]+(?:\.[^.*?]+){2,}$/.test(root)) {
        throw new Error('Select a specific ioBroker device or channel');
    }
    const parent = await adapter.getForeignObjectAsync(root);
    if (!parent || !['device', 'channel'].includes(parent.type)) {
        throw new Error('The selected object must be a device or channel');
    }
    const objects = await adapter.getForeignObjectsAsync(`${root}.*`);
    objects[root] = parent;
    if (Object.keys(objects).length > 5000) {
        throw new Error('The selected object contains too many descendants');
    }
    const controls = new ChannelDetector().detect({objects, id: root, ignoreEnums: true}) || [];
    return controls.map(control => ({
        type: control.type,
        states: control.states.filter(state => state.id && objects[state.id]?.type === 'state' &&
            objects[state.id].common.write === true).map(state => ({
            id: state.id, name: state.name, common: {
                type: objects[state.id].common.type,
                role: objects[state.id].common.role,
                unit: objects[state.id].common.unit,
            },
        })),
    })).filter(control => control.states.length);
}

/**
 * @param adapter - ioBroker adapter.
 * @param client - EOS client.
 * @param config - Current adapter settings.
 * @param mapping - Draft device mapping.
 */
async function previewDeviceControl(adapter, client, config, mapping) {
    const draft = {...mapping, enabled: true};
    const settings = {...config, devices: [draft]};
    validateConfig(settings);
    const plan = await client.plan();
    const instructions = activeInstructions(plan, Date.now(), settings.maxPlanAge);
    const instruction = instructions.get(draft.resourceId);
    if (!instruction) {
        throw new Error(`No active instruction for ${draft.resourceId}`);
    }
    const controller = new Controller(adapter, client, settings);
    const commands = await controller.prepareCommands(instructions);
    const modeObject = await adapter.getForeignObjectAsync(draft.modeState);
    if (!modeObject || modeObject.type !== 'state' || !modeObject.common.write) {
        throw new Error(`Target ${draft.modeState} is not a writable state`);
    }
    for (const [mode, value] of Object.entries(draft.parsedModes)) {
        if (typeof value !== modeObject.common.type ||
            (typeof value === 'number' &&
                ((typeof modeObject.common.min === 'number' && value < modeObject.common.min) ||
                 (typeof modeObject.common.max === 'number' && value > modeObject.common.max)))) {
            throw new Error(`Mapped value for ${mode} has an incompatible type or is outside the state limits`);
        }
        if (modeObject.common.states && Object.keys(modeObject.common.states).length &&
            !Object.hasOwn(modeObject.common.states, String(value))) {
            throw new Error(`Mapped value for ${mode} is not listed in the state options`);
        }
    }
    const targets = [];
    for (const [id, value] of commands[0].writes) {
        const object = await adapter.getForeignObjectAsync(id);
        if (!object || object.type !== 'state' || !object.common.write || object.common.type !== typeof value) {
            throw new Error(`Target ${id} is no longer writable or compatible`);
        }
        targets.push({id, value, type: object.common.type, unit: object.common.unit,
            min: object.common.min, max: object.common.max});
    }
    return {generatedAt: plan.generated_at, validUntil: plan.valid_until,
        instruction, writes: commands[0].writes, targets};
}

module.exports = {detectControlCandidates, previewDeviceControl};
