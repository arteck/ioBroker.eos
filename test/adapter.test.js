'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {activeInstructions} = require('../lib/plan');
const {Controller, validateConfig} = require('../lib/controller');
const {EosClient} = require('../lib/eosClient');
const {mergeMeasurementKeys} = require('../lib/measurements');
const {createMeasurementEditor, measurementFieldWidth} = require('../src-admin/measurements');
const {configuredGroups, createDeviceEditor} = require('../src-admin/devices');
const {createConfigurationEditor} = require('../src-admin/configuration');
const {redact, schemaAtPath, configurationHints, loadConfiguration, checkConfigurationChange,
    updateConfiguration} = require('../lib/eosSettings');
const {validateConfigurationChange} = require('../lib/eosValidation');
const {EosReadings, parseSeries} = require('../lib/eosReadings');
const {detectControlCandidates, previewDeviceControl} = require('../lib/controlAssistant');
const adminConfig = require('../admin/jsonConfig.json');

const now = Date.parse('2026-01-01T12:00:00Z');
/**
 * @param {string} resource
 * @param {string} time
 * @param {string} [mode]
 * @returns {{type: string, resource_id: string, execution_time: string, operation_mode_id: string,
 * operation_mode_factor: number, peak_shaving_threshold_w: number | null}}
 */
const instruction = (resource, time, mode = 'SELF_CONSUMPTION') => ({
    type: 'FRBCInstruction',
    resource_id: resource,
    execution_time: time,
    operation_mode_id: mode,
    operation_mode_factor: 0.5,
    peak_shaving_threshold_w: null,
});
const plan = () => ({
    id: 'plan',
    generated_at: '2026-01-01T11:59:00Z',
    valid_from: '2026-01-01T11:00:00Z',
    valid_until: '2026-01-01T13:00:00Z',
    instructions: [
        instruction('bat1', '2026-01-01T11:00:00Z', 'IDLE'),
        instruction('bat1', '2026-01-01T11:45:00Z'),
        instruction('bat1', '2026-01-01T12:15:00Z', 'IDLE'),
    ],
});
const config = () => ({
    pollInterval: 30,
    requestTimeout: 10,
    maxPlanAge: 900,
    maxMeasurementAge: 600,
    controlEnabled: true,
    measurements: [{stateId: 'sensor.0.soc', key: 'bat1-soc-factor', factor: 0.01}],
    devices: [{
        resourceId: 'bat1',
        enabled: true,
        modeState: 'hardware.0.mode',
        modes: '{"IDLE":0,"SELF_CONSUMPTION":2}',
        factorState: 'hardware.0.factor',
        thresholdState: '',
    }],
});

test('admin loads the device and EOS configuration components', () => {
    assert.equal(adminConfig.items._devices.items.deviceEditor.name, 'EosAdmin/Components/DeviceEditor');
    assert.equal(adminConfig.items._eosConfiguration.items.configurationEditor.name, 'EosAdmin/Components/ConfigurationEditor');
});

test('device tabs use EOS collections and keep device types distinct', () => {
    const groups = configuredGroups({devices: {
        batteries: {bat1: {device_id: 'bat1'}, bat2: {device_id: 'bat2'}},
        electric_vehicles: {ev1: {device_id: 'ev1'}},
        heat_sources: {hp1: {device_id: 'hp1', kind: 'heat_pump'}},
        inverters: {}, home_appliances: null,
    }});
    assert.deepEqual(groups.map(group => [group.key, group.entries.map(([id]) => id)]),
        [['batteries', ['bat1', 'bat2']], ['electric_vehicles', ['ev1']], ['heat_pumps', ['hp1']]]);
    assert.throws(() => configuredGroups({devices: {batteries: {same: {}}, inverters: {same: {}}}}), /not unique/);
    assert.throws(() => configuredGroups({devices: {batteries: 'bad'}}), /Unsupported/);
});

test('device editor loads unsaved EOS URL and preserves existing mappings', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const calls = [];
    const data = {...config(), eosUrl: 'http://127.0.0.1:27333'};
    const Editor = createDeviceEditor({}, Generic, {}, null, {t: value => value});
    const editor = new Editor({alive: true, data, oContext: {
        adapterName: 'eos', instance: 0,
        socket: {sendTo: async (_instance, command, message) => {
            calls.push([command, message]);
            return {config: {devices: {batteries: {bat1: {device_id: 'bat1'}}}}};
        }},
    }});
    editor.mounted = true;
    await editor.reload();
    assert.deepEqual(calls, [['loadEosConfiguration', {
        eosUrl: 'http://127.0.0.1:27333',
        requestTimeout: 10,
    }]]);
    assert.deepEqual(editor.state.groups.map(group => group.key), ['batteries']);
    assert.equal(editor.state.loadedUrl, 'http://127.0.0.1:27333');
    assert.deepEqual(data.devices, config().devices);
});

test('device editor state picker accepts ioBroker states only', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const editor = new Editor({data: {devices: [{resourceId: 'bat1', modeState: 'hardware.0.mode'}]},
        oContext: {adapterName: 'eos', socket: {}}});
    editor.state.picker = {index: 0, field: 'modeState'};
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const picker = flatten(editor.render()).find(node => node.type === 'DialogSelectID');
    assert.deepEqual(picker.props.types, ['state']);
});

test('all device state selectors are aligned beside their fields and open the correct picker', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const editor = new Editor({data: {devices: [{resourceId: 'bat1', modeState: 'hardware.0.mode',
        modes: '{}', factorState: 'hardware.0.factor', thresholdState: 'hardware.0.threshold'}]},
    oContext: {adapterName: 'eos', socket: {}}});
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const rows = flatten(editor.render()).filter(node => node.type === 'div' &&
        node.props?.style?.display === 'flex' && node.children[1]?.props?.['aria-label'] === 'Select ioBroker state');
    assert.equal(rows.length, 3);
    for (const [index, field] of ['modeState', 'factorState', 'thresholdState'].entries()) {
        const [input, button] = rows[index].children;
        assert.equal(input.props.value, editor.props.data.devices[0][field]);
        assert.equal(button.props.style.flexShrink, 0);
        assert.equal(button.props['aria-label'], 'Select ioBroker state');
        button.props.onClick();
        const dialog = flatten(editor.render()).find(node => node.type === 'DialogSelectID');
        assert.equal(dialog.props.selected, input.props.value);
        assert.deepEqual(editor.state.picker, {index: 0, field});
    }
});

test('each device has a table mapping EOS control values to its own states and modes', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const data = config();
    data.devices.push({...data.devices[0], resourceId: 'bat2', modeState: 'other.0.mode',
        factorState: 'other.0.factor'});
    const editor = new Editor({data, oContext: {}});
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const cards = flatten(editor.render()).filter(node => node.type === 'div' && node.props?.style?.border);
    assert.equal(cards.length, 2);
    for (const [index, card] of cards.entries()) {
        const nodes = flatten(card);
        assert.equal(nodes.filter(node => node.type === 'table').length, 2);
        const inputs = nodes.filter(node => node.type === 'TextField' &&
            ['Operating mode', 'Operation factor', 'Peak-shaving threshold (optional)'].includes(node.props.label));
        assert.deepEqual(inputs.map(input => input.props.value),
            [data.devices[index].modeState, data.devices[index].factorState, '']);
        assert.ok(nodes.some(node => node.type === 'td' && node.children.includes('SELF_CONSUMPTION')));
    }
    const factorInput = flatten(cards[1]).find(node => node.type === 'TextField' && node.props.label === 'Operation factor');
    factorInput.props.onChange({target: {value: 'bydhvs.0.control.factor'}});
    assert.equal(editor.draftMappings[1].factorState, 'bydhvs.0.control.factor');
    assert.equal(editor.draftMappings[1].enabled, false);
    assert.equal(editor.draftMappings[0].factorState, data.devices[0].factorState);
});

test('device editor requires an unchanged preview to enable control', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const settings = {...config(), eosUrl: 'http://127.0.0.1:8503'};
    settings.devices[0].enabled = false;
    const editor = new Editor({alive: true, data: settings, oContext: {
        adapterName: 'eos', instance: 0, socket: {sendTo: async () => ({
            eosUrl: 'http://127.0.0.1:8503', generatedAt: '2026-01-01T12:00:00Z',
            instruction: {operation_mode_id: 'SELF_CONSUMPTION'},
            targets: [{id: 'hardware.0.mode', value: 2, type: 'number'}],
        })},
    }});
    editor.mounted = true;
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const checkbox = () => flatten(editor.render()).find(node => node.type === 'input');
    checkbox().props.onChange({target: {checked: true}});
    assert.match(editor.state.error, /Preview/);
    await editor.inspect(0, settings.devices[0]);
    checkbox().props.onChange({target: {checked: true}});
    assert.equal(editor.draftMappings[0].enabled, true);
    editor.update(0, 'factorState', 'hardware.0.other');
    assert.equal(editor.draftMappings[0].enabled, false);
    checkbox().props.onChange({target: {checked: true}});
    assert.equal(editor.draftMappings[0].enabled, false);
    assert.match(editor.state.error, /Preview/);
});

test('device mapping drafts cannot persist incomplete or conflicting entries', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
        onChange(field, value, callback) { this.props.data[field] = value; callback(); }
    }
    const Editor = createDeviceEditor({}, Generic, {}, null, {t: value => value});
    const data = config();
    const editor = new Editor({data});
    editor.mounted = true;
    editor.commit([...data.devices, {
        resourceId: 'bat2', enabled: false, modeState: '', modes: '{}',
        factorState: '', factorScale: 1, factorOffset: 0, thresholdState: '',
    }]);
    editor.update(1, 'modeState', 'hardware.0.mode2');
    await editor.applyMappings();
    assert.equal(data.devices.length, 1);
    assert.match(editor.state.error, /non-empty object/);
    editor.update(1, 'modes', '{"RUN":1}');
    editor.update(1, 'factorState', 'hardware.0.factor2');
    await editor.applyMappings();
    assert.equal(data.devices.length, 2);
    assert.equal(data.devices[1].modes, '{"RUN":1}');
    assert.equal(editor.state.draftMappings, null);
    editor.update(1, 'modeState', 'different');
    data.devices[0].modeState = 'changed.elsewhere';
    await editor.applyMappings();
    assert.match(editor.state.error, /changed while editing/);
    assert.equal(data.devices[1].modeState, 'hardware.0.mode2');
});

test('duplicate existing mappings remain visible for correction', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const data = config();
    data.devices.push({...data.devices[0], modeState: 'hardware.0.duplicate'});
    const editor = new Editor({data, oContext: {}});
    editor.state.groups = configuredGroups({devices: {batteries: {bat1: {}}}});
    editor.state.selected = 'batteries';
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const fields = flatten(editor.render()).filter(node => node.type === 'TextField' &&
        node.props.label === 'Operating mode');
    assert.deepEqual(fields.map(field => field.props.value), ['hardware.0.mode', 'hardware.0.duplicate']);
});

test('the device editor does not offer adding control mappings', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Tabs', 'Tab'].map(key => [key, key]));
    const Editor = createDeviceEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const editor = new Editor({alive: true, data: {devices: []}, oContext: {}});
    editor.state.groups = configuredGroups({devices: {
        batteries: {bat1: {}}, heat_sources: {hp1: {kind: 'heat_pump'}},
    }});
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const addButtons = () => flatten(editor.render()).filter(node => node.type === 'Button' &&
        node.children.includes('Add device mapping'));
    editor.state.selected = 'other';
    assert.equal(addButtons().length, 0);
    editor.state.selected = 'heat_pumps';
    assert.equal(addButtons().length, 0);
    editor.state.selected = 'batteries';
    assert.equal(addButtons().length, 0);
});

const configSchema = () => ({
    paths: {'/v1/config': {get: {}, put: {requestBody: {content: {'application/json': {
        schema: {$ref: '#/components/schemas/SettingsEOS'},
    }}}}}},
    components: {schemas: {
        SettingsEOS: {type: 'object', properties: {general: {$ref: '#/components/schemas/General'}}},
        General: {type: 'object', properties: {
            timezone: {type: 'string'}, password: {type: 'string'},
            computed: {type: 'string', readOnly: true},
            array: {type: 'array', items: {type: 'number'}},
        }},
    }},
});

test('EOS configuration uses writable schema paths and masks secrets', async () => {
    const schema = configSchema();
    const config = {general: {timezone: 'Europe/Berlin', password: 'real-secret', computed: 'derived', array: [1]}};
    const client = {configuration: async () => config, openApi: async () => schema};
    assert.deepEqual(redact(config), {...config, general: {...config.general, password: '***'}});
    assert.equal(schemaAtPath(schema, ['general', 'timezone']).type, 'string');
    assert.equal(schemaAtPath(schema, ['general', 'array', '0']).type, 'number');
    assert.throws(() => schemaAtPath(schema, ['general', 'computed']), /not editable/);
    assert.throws(() => schemaAtPath(schema, ['general', '__proto__']), /Invalid/);
    schema.components.schemas.SettingsEOS.properties.locked = {$ref: '#/components/schemas/General', readOnly: true};
    assert.throws(() => schemaAtPath(schema, ['locked', 'timezone']), /not editable/);
    await checkConfigurationChange(client, ['general', 'timezone'], 'Europe/Berlin', 'UTC');
    await assert.rejects(checkConfigurationChange(client, ['general', 'timezone'], 'old', 'UTC'), /changed since/);
    await assert.rejects(checkConfigurationChange(client, ['general'], redact(config.general), {password: 'x'}), /secret fields individually/);
    assert.deepEqual(configurationHints({general: {latitude: null, longitude: 8}, elecprice: {provider: null}}),
        ['EOS location is incomplete', 'No EOS electricity price provider is selected']);
    assert.match(configurationHints({ems: {mode: 'PREDICTION'}})[0], /does not generate/);
    assert.match(configurationHints({ems: {mode: 'DISABLED'}})[0], /disabled/);
});

test('configuration check validates field schemas without changing EOS', async () => {
    const schema = configSchema();
    schema.components.schemas.General.properties.limit = {anyOf: [
        {type: 'integer', minimum: 0, maximum: 10}, {type: 'null'},
    ]};
    schema.components.schemas.General.properties.mode = {$ref: '#/components/schemas/Mode'};
    schema.components.schemas.Mode = {type: 'string', enum: ['AUTO', 'OFF']};
    const client = {
        configuration: async () => ({general: {limit: 5, mode: 'AUTO'}}),
        openApi: async () => schema,
        updateConfiguration: () => { throw new Error('must not write'); },
        saveConfiguration: () => { throw new Error('must not save'); },
    };
    const request = {path: ['general', 'limit'], expected: 5, value: 11};
    const invalid = await validateConfigurationChange(client, request);
    assert.equal(invalid.valid, false);
    assert.ok(invalid.errors.some(error => error.keyword === 'maximum' && error.params.limit === 10));
    assert.equal((await validateConfigurationChange(client, {...request, value: null})).valid, true);
    assert.equal((await validateConfigurationChange(client, {...request, value: '5'})).valid, false);
    assert.equal((await validateConfigurationChange(client, {
        path: ['general', 'mode'], expected: 'AUTO', value: 'INVALID',
    })).valid, false);
    await assert.rejects(validateConfigurationChange(client, {...request, expected: 4}), /changed since/);
});

test('EOS update blocks control, applies a single change and reports persistence failures', async () => {
    const calls = [];
    const client = {
        configuration: async () => ({general: {timezone: 'Europe/Berlin'}}),
        openApi: async () => configSchema(),
        updateConfiguration: async (path, value) => {
            calls.push(['update', path, value]);
            return {general: {timezone: value}};
        },
        saveConfiguration: async () => { calls.push(['save']); throw new Error('disk error'); },
    };
    const controller = {
        blockControl: async () => calls.push(['block']),
        rememberControlBaseline: async () => calls.push(['baseline']),
    };
    const result = await updateConfiguration(client, controller, {
        path: ['general', 'timezone'], expected: 'Europe/Berlin', value: 'UTC',
    });
    assert.deepEqual(calls, [['block'], ['update', ['general', 'timezone'], 'UTC'], ['save'], ['baseline']]);
    assert.deepEqual(result, {applied: true, persisted: false, controlBlocked: true, error: 'disk error'});
    calls.length = 0;
    await assert.rejects(updateConfiguration(client, controller, {
        path: ['general', 'timezone'], expected: 'stale', value: 'UTC',
    }), /changed since/);
    assert.deepEqual(calls, []);
});

test('EOS update persists a verified value and reports a missing plan baseline', async () => {
    const calls = [];
    const client = {
        configuration: async () => ({general: {timezone: 'Europe/Berlin'}}),
        openApi: async () => configSchema(),
        updateConfiguration: async () => { calls.push('update'); return {general: {timezone: 'UTC'}}; },
        saveConfiguration: async () => calls.push('save'),
    };
    const controller = {
        blockControl: async () => calls.push('block'),
        rememberControlBaseline: async () => { calls.push('baseline'); },
    };
    const request = {path: ['general', 'timezone'], expected: 'Europe/Berlin', value: 'UTC'};
    assert.deepEqual(await updateConfiguration(client, controller, request),
        {applied: true, persisted: true, controlBlocked: true, error: ''});
    assert.deepEqual(calls, ['block', 'update', 'save', 'baseline']);
    controller.rememberControlBaseline = async () => { throw new Error('plan unavailable'); };
    const result = await updateConfiguration(client, controller, request);
    assert.equal(result.persisted, true);
    assert.equal(result.controlBlocked, true);
    assert.match(result.error, /plan unavailable/);
});

    test('EOS update refuses to persist a different effective value or an unknown outcome', async () => {
        const calls = [];
        const client = {
            configuration: async () => ({general: {timezone: 'Europe/Berlin'}}),
            openApi: async () => configSchema(),
            updateConfiguration: async () => ({general: {timezone: 'Europe/Berlin'}}),
            saveConfiguration: async () => calls.push('save'),
        };
        const controller = {
            blockControl: async () => calls.push('block'),
            rememberControlBaseline: async () => calls.push('baseline'),
        };
        const request = {path: ['general', 'timezone'], expected: 'Europe/Berlin', value: 'UTC'};
        const mismatch = await updateConfiguration(client, controller, request);
        assert.equal(mismatch.applied, false);
        assert.match(mismatch.error, /different value/);
        assert.deepEqual(calls, ['block', 'baseline']);
        calls.length = 0;
        client.updateConfiguration = async () => { throw new Error('timeout'); };
        const timeout = await updateConfiguration(client, controller, request);
        assert.equal(timeout.persisted, false);
        assert.match(timeout.error, /timeout/);
        assert.deepEqual(calls, ['block', 'baseline']);
    });

    test('configuration masks password-formatted schema fields even under unfamiliar names', async () => {
        const openApi = configSchema();
        openApi.components.schemas.General.properties.credential = {type: 'string', format: 'password'};
        openApi.paths['/v1/config'].get.responses = {'200': {content: {'application/json': {
            schema: {$ref: '#/components/schemas/SettingsEOS'},
        }}}};
        const client = {configuration: async () => ({general: {credential: 'private'}}), openApi: async () => openApi};
        const {config: result} = await loadConfiguration(client);
        assert.equal(result.general.credential, '***');
        delete openApi.paths['/v1/config'].get.responses;
        assert.equal((await loadConfiguration(client)).config.general.credential, '***');
        await assert.rejects(checkConfigurationChange(client, ['general'], result.general, {credential: 'replacement'}),
            /secret fields individually/);
    });
test('admin separates automatically read EOS values from device control', () => {
    assert.equal(adminConfig.items['_measurements'], undefined);
    assert.equal(adminConfig.items._sendMeasurements.label, 'Send measurements to EOS');
    assert.equal(adminConfig.items._sendMeasurements.items.measurementEditor.name, 'EosAdmin/Components/MeasurementEditor');
    assert.equal(adminConfig.items._devices.label, 'Device control');
    assert.equal(adminConfig.items._devices.items['eosMeasurementsConfirmed'], undefined);
});

test('EOS configuration sections are expanded initially without expanding nested objects', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const Editor = createConfigurationEditor(React, Generic, {Button: 'Button'}, {t: value => value});
    const editor = new Editor({alive: true});
    const section = editor.renderValue(['general'], {nested: {setting: true}});
    assert.equal(section.type, 'details');
    assert.equal(section.props.open, true);
    const summary = section.children.find(child => child?.type === 'summary');
    assert.equal(summary.props.style.cursor, 'pointer');
    assert.ok(summary.props.style.backgroundColor);
    const nested = section.children.find(child => child?.type === 'details');
    assert.equal(nested.props.open, false);
});

test('configuration editor checks a draft without saving and clears stale results', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const calls = [];
    const Editor = createConfigurationEditor(React, Generic, {Button: 'Button', TextField: 'TextField'}, {t: value => value});
    const editor = new Editor({alive: true, oContext: {adapterName: 'eos', instance: 0, socket: {
        sendTo: async (_instance, command, data) => {
            calls.push([command, data]);
            return {valid: false, errors: [{path: '/', keyword: 'maximum', message: 'must be <= 10', params: {limit: 10}}]};
        },
    }}});
    editor.mounted = true;
    const openApi = configSchema();
    openApi.components.schemas.General.properties.limit = {type: 'integer', maximum: 10};
    editor.state.openApi = openApi;
    editor.beginEdit(['general', 'limit'], 5, {type: 'integer'});
    const firstEdit = /** @type {{text: string}} */ (
        /** @type {unknown} */ (editor.state.editing));
    firstEdit.text = '11';
    await editor.validate();
    assert.deepEqual(calls, [['validateEosConfiguration', {path: ['general', 'limit'], expected: 5, value: 11}]]);
    assert.match(editor.state.error, /Maximum.*10/);
    const result = editor.renderValue(['general', 'limit'], 5);
    const edit = result.children.find(child => child?.type === 'div');
    const input = edit.children.find(child => child?.type === 'TextField');
    input.props.onChange({target: {value: '8'}});
    assert.equal(editor.state.error, '');
    assert.equal(editor.state.notice, '');
    const secondEdit = /** @type {{text: string}} */ (
        /** @type {unknown} */ (editor.state.editing));
    secondEdit.text = '{';
    await editor.validate();
    assert.match(editor.state.error, /valid JSON/);
    assert.equal(calls.length, 1);
});

test('EOS configuration editor reports partial success without retaining a secret', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const calls = [];
    const Editor = createConfigurationEditor({}, Generic, {}, {t: value => value});
    const editor = new Editor({alive: true, oContext: {adapterName: 'eos', instance: 0, socket: {
        sendTo: async (_instance, command, data) => {
            calls.push([command, data]);
            return command === 'updateEosConfiguration'
                ? {applied: true, persisted: false, controlBlocked: true, error: 'disk error'}
                : {config: {general: {password: '***'}}, openApi: configSchema(), controlBlocked: true};
        },
    }}});
    editor.mounted = true;
    editor.state.editing = {path: ['general', 'password'], expected: '***', text: 'new-secret',
        secret: true, schema: {type: 'string'}};
    const previousWindow = global.window;
    Object.defineProperty(global, 'window', {value: {confirm: () => true}, configurable: true, writable: true});
    try {
        await editor.save();
    } finally {
        global.window = previousWindow;
    }
    assert.match(editor.state.error, /Change applied.*disk error/);
    assert.equal(editor.state.controlBlocked, true);
    assert.equal(editor.state.editing, null);
    assert.equal(JSON.stringify(editor.state).includes('new-secret'), false);
    assert.equal(calls[0][1].value, 'new-secret');
});

test('imports new measurement keys without changing existing or unsaved mappings', () => {
    const existing = [{stateId: 'sensor.0.soc', key: 'soc', factor: 0.01},
        {stateId: 'sensor.0.old', key: 'old', factor: 2}];
    const keys = ['date_time', 'soc', 'grid', 'grid'];
    const result = mergeMeasurementKeys(existing, keys);
    assert.deepEqual(result, [...existing, {stateId: '', key: 'grid', factor: 1}]);
    assert.equal(existing.length, 2);
    assert.equal(mergeMeasurementKeys(result, keys), null);
    assert.throws(() => mergeMeasurementKeys(null, keys), /mappings are invalid/);
    assert.throws(() => mergeMeasurementKeys([], ['date_time']), /no measurement keys/);
    assert.throws(() => mergeMeasurementKeys([], null), /invalid measurement key list/);
});

test('measurement state selector is aligned beside the input and opens the correct row', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Table', 'TableBody', 'TableCell', 'TableHead', 'TableRow'].map(key => [key, key]));
    const Editor = createMeasurementEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const editor = new Editor({alive: true, data: {measurements: [
        {key: 'first', stateId: 'sensor.0.first', factor: 1},
        {key: 'second', stateId: 'sensor.0.second', factor: 1},
    ]}, oContext: {adapterName: 'eos', socket: {}}});
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const nodes = flatten(editor.render());
    const layout = nodes.filter(node => node.type === 'div' && node.props?.style?.display === 'flex');
    assert.equal(layout.length, 2);
    assert.equal(layout[1].children[0].props.value, 'sensor.0.second');
    assert.equal(layout[1].children[1].type, 'Button');
    layout[1].children[1].props.onClick();
    const dialog = flatten(editor.render()).find(node => node.type === 'DialogSelectID');
    assert.equal(dialog.props.selected, 'sensor.0.second');
    assert.deepEqual(dialog.props.types, ['state']);
});

test('measurement fields expand for long values and keep the factor compact', () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Table', 'TableBody', 'TableCell', 'TableHead', 'TableRow'].map(key => [key, key]));
    const Editor = createMeasurementEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const key = 'a-long-eos-measurement-key';
    const stateId = 'sensor.0.an.even.longer.state.identifier';
    const editor = new Editor({alive: true, data: {measurements: [{key, stateId, factor: 0.01}]},
        oContext: {adapterName: 'eos', socket: {}}});
    const flatten = node => [node, ...(node.children || []).flat(Infinity)
        .flatMap(child => child && typeof child === 'object' ? flatten(child) : [])];
    const nodes = flatten(editor.render());
    const inputs = nodes.filter(node => node.type === 'TextField');
    assert.equal(inputs[0].props.style.minWidth, measurementFieldWidth(key));
    assert.equal(inputs[1].props.style.minWidth, measurementFieldWidth(stateId));
    assert.equal(inputs[2].props.style.width, 80);
    assert.equal(inputs[2].props.value, 0.01);
    assert.ok(nodes.some(node => node.type === 'div' && node.props?.style?.overflowX === 'auto'));
    assert.equal(measurementFieldWidth('a'.repeat(30)), 'calc(33ch + 32px)');
    assert.equal(measurementFieldWidth('a'.repeat(31)), 'calc(34ch + 32px)');
});

test('measurement editor locks all edits until the import is applied', async () => {
    /** @type {(value: {keys: string[]}) => void} */
    let finishRequest = () => { throw new Error('Measurement request has not started'); };
    /** @type {() => void} */
    let finishUpdate = () => { throw new Error('Measurement update has not started'); };
    const data = {measurements: [{key: 'soc', stateId: 'unsaved.state', factor: 0.01}]};
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        componentDidMount() {}
        setState(change) { Object.assign(this.state, change); }
        forceUpdate() {}
        onChange(attr, value, callback) {
            assert.equal(attr, 'measurements');
            data.measurements = value;
            finishUpdate = callback;
        }
    }
    const React = {createElement: (type, props, ...children) => ({type, props, children})};
    const material = Object.fromEntries(['Button', 'TextField', 'Table', 'TableBody', 'TableCell', 'TableHead', 'TableRow'].map(key => [key, key]));
    const Editor = createMeasurementEditor(React, Generic, material, 'DialogSelectID', {t: value => value});
    const editor = new Editor({
        alive: true, data,
        oContext: {adapterName: 'eos', instance: 0, socket: {
            sendTo(instance, command) {
                assert.equal(instance, 'eos.0');
                assert.equal(command, 'importMeasurementKeys');
                return new Promise(resolve => { finishRequest = resolve; });
            },
        }},
    });
    editor.mounted = true;
    const loading = editor.loadKeys();
    assert.equal(editor.state.loadingKeys, true);
    const flatten = node => [node, ...(node.children || []).flatMap(child =>
        child && typeof child === 'object' ? flatten(child) : [])];
    const inputs = flatten(editor.render()).filter(node => node.type === 'TextField' || node.type === 'Button');
    assert.ok(inputs.length > 0);
    assert.ok(inputs.every(input => input.props.disabled));
    editor.updateMapping(0, 'stateId', 'must-not-write');
    editor.removeMapping(0);
    editor.addMapping();
    assert.deepEqual(data.measurements, [{key: 'soc', stateId: 'unsaved.state', factor: 0.01}]);
    await new Promise(resolve => setImmediate(resolve));
    finishRequest({keys: ['soc', 'grid']});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(editor.state.loadingKeys, true);
    assert.deepEqual(data.measurements, [
        {key: 'soc', stateId: 'unsaved.state', factor: 0.01},
        {key: 'grid', stateId: '', factor: 1},
    ]);
    finishUpdate();
    await loading;
    assert.equal(editor.state.loadingKeys, false);
    editor.updateMapping(0, 'stateId', 'updated.state');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(data.measurements[0].stateId, 'updated.state');
    finishUpdate();
    editor.state.selectedIndex = 0;
    const selector = flatten(editor.render()).find(node => node.type === 'DialogSelectID');
    assert.deepEqual(selector.props.types, ['state']);
});

test('measurement editor reports import errors without changing mappings', async () => {
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
    }
    const Editor = createMeasurementEditor({}, Generic, {}, null, {});
    const data = {measurements: [{key: 'soc', stateId: '', factor: 1}]};
    const editor = new Editor({alive: true, data, oContext: {
        adapterName: 'eos', instance: 0, socket: {sendTo: async () => ({error: 'EOS offline'})},
    }});
    editor.mounted = true;
    await editor.loadKeys();
    assert.equal(editor.state.error, 'EOS offline');
    assert.equal(editor.state.loadingKeys, false);
    assert.deepEqual(data.measurements, [{key: 'soc', stateId: '', factor: 1}]);
});

test('measurement import waits for an in-progress edit before reading the table', async () => {
    /** @type {() => void} */
    let finishUpdate = () => { throw new Error('Measurement update has not started'); };
    let requests = 0;
    const data = {measurements: [{key: 'soc', stateId: 'original', factor: 1}]};
    class Generic {
        constructor(props) { this.props = props; this.state = {}; }
        setState(change) { Object.assign(this.state, change); }
        forceUpdate() {}
        onChange(_attr, value, callback) {
            data.measurements = value;
            finishUpdate = callback;
        }
    }
    const Editor = createMeasurementEditor({}, Generic, {}, null, {});
    const editor = new Editor({alive: true, data, oContext: {
        adapterName: 'eos', instance: 0, socket: {sendTo: async () => {
            requests++;
            return {keys: ['soc']};
        }},
    }});
    editor.mounted = true;
    editor.updateMapping(0, 'stateId', 'new.unsaved.value');
    const loading = editor.loadKeys();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests, 0);
    finishUpdate();
    await loading;
    assert.equal(requests, 1);
    assert.equal(data.measurements[0].stateId, 'new.unsaved.value');
});

test('existing mappings send measurements to EOS and unassigned keys are ignored', async () => {
    const settings = config();
    settings.measurements.push({stateId: '', key: 'unused', factor: 1});
    const h = harness({config: settings});
    await h.controller.cycle();
    assert.deepEqual(h.measurements, [['bat1-soc-factor', 0.5, now]]);
    assert.equal(h.values['plan.valid'], true);
    settings.measurements.push({stateId: '', key: 'unused', factor: 1});
    assert.throws(() => validateConfig(settings), /Duplicate measurement key/);
});

function harness(options = {}) {
    const values = {};
    const objects = {};
    const writes = [];
    const measurements = [];
    const warnings = [];
    const foreign = {
        'sensor.0.soc': {val: 50, ts: now - 1000, q: 0, ack: true},
        'hardware.0.mode': {val: 0, q: 0, ack: true},
        'hardware.0.factor': {val: 0, q: 0, ack: true},
    };
    const adapter = {
        namespace: 'eos.0',
        log: {warn(message) { warnings.push(message); }},
        async setStateAsync(id, value) { values[id] = value; },
        async getStateAsync(id) { return Object.hasOwn(values, id) ? {val: values[id]} : null; },
        async setObjectNotExistsAsync(id, object) { objects[id] ||= object; },
        async getStatesAsync() {
            return Object.fromEntries(Object.entries(values)
                .filter(([id]) => /^devices\.[A-Za-z0-9_-]+\.present$/.test(id))
                .map(([id, val]) => [`eos.0.${id}`, {val}]));
        },
        async getForeignStateAsync(id) { return foreign[id]; },
        async getForeignObjectAsync(id) {
            return {type: 'state', common: {write: true, type: id.includes('mode') ? 'number' : 'number'}};
        },
        async setForeignStateAsync(id, value, ack) {
            writes.push({id, value, ack});
            foreign[id] = {val: value, ack: false, q: 0};
        },
    };
    const client = {
        async health() { if (options.healthError) { throw new Error('offline'); } return {}; },
        async plan() { return options.plan || plan(); },
        async configuration() { return options.eosConfig || {devices: {}}; },
        async optimizationDetails() { return {energy_management_plan_id: (options.plan || plan()).id,
            generated_at: '2026-01-01T11:59:00Z',
            warnings: /** @type {Array<{code: string, message: string, devices: string[]}>} */ ([])}; },
        async measurement(...args) { measurements.push(args); },
    };
    const controller = new Controller(adapter, client, options.config || config(), () => now);
    return {controller, values, writes, measurements, foreign, adapter, objects, client, warnings};
}

test('discovers EOS devices without control mappings even when the plan fails', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}, eosConfig: {devices: {
        inverters: {sma_tripower: {}}, batteries: {byd_speicher: {}},
    }}});
    h.client.plan = async () => { throw new Error('EOS plan HTTP 404'); };
    await h.controller.createStates();
    await h.controller.cycle();
    assert.equal(h.objects['devices.sma_tripower'].type, 'device');
    assert.equal(h.objects['devices.byd_speicher'].type, 'device');
    assert.equal(h.values['devices.sma_tripower.type'], 'inverters');
    assert.equal(h.values['devices.byd_speicher.present'], true);
    assert.equal(h.objects['devices.byd_speicher.present'].common.write, false);
    assert.equal(h.values['info.deviceDiscoveryError'], '');
    assert.match(h.values['info.lastError'], /404/);
    assert.deepEqual(h.writes, []);
});

test('reads EOS measurements and forecasts without creating missing values or controlling devices', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}});
    const readings = new EosReadings(h.adapter, {
        measurementKeys: async () => ['date_time', 'bat1-soc-factor', 'bat1-temperature-degc'],
        predictionKeys: async () => ['pvforecast_ac_power'],
        series: async (kind, key) => ({
            data: key === 'bat1-temperature-degc' ? {} : kind === 'measurement' ?
                {'2026-01-01T11:59:00Z': 0.6} :
                {'2026-01-01T11:00:00Z': 500, '2026-01-01T13:00:00Z': 900},
        }),
    }, h.controller.config, () => now, () => false);
    await readings.createStates();
    await readings.refresh([{id: 'bat1', measurementKeys: ['bat1-soc-factor', 'bat1-temperature-degc']}]);
    assert.equal(h.values['measurements.bat1-soc-factor.value'], 0.6);
    assert.equal(h.values['devices.bat1.measurements.bat1-soc-factor.value'], 0.6);
    assert.equal(h.values['measurements.bat1-soc-factor.fresh'], true);
    assert.equal(h.values['measurements.bat1-temperature-degc.available'], false);
    assert.equal(h.values['measurements.bat1-temperature-degc.value'], null);
    assert.equal(h.values['predictions.pvforecast_ac_power.value'], 500);
    assert.equal(Object.keys(JSON.parse(h.values['predictions.pvforecast_ac_power.series'])).length, 2);
    assert.equal(h.objects['measurements.bat1-soc-factor.value'].common.write, false);
    assert.equal(h.values['info.readingsError'], '');
    assert.deepEqual(h.writes, []);
});

test('readings report per-key errors and retain old values without claiming freshness', async () => {
    const h = harness();
    const readings = new EosReadings(h.adapter, {
        measurementKeys: async () => ['bat1-soc-factor'],
        predictionKeys: async () => [],
        series: async () => { throw new Error('EOS unavailable'); },
    }, h.controller.config, () => now, () => false);
    h.values['measurements.bat1-soc-factor.value'] = 0.6;
    await readings.refresh([]);
    assert.equal(h.values['measurements.bat1-soc-factor.value'], 0.6);
    assert.equal(h.values['measurements.bat1-soc-factor.available'], false);
    assert.equal(h.values['measurements.bat1-soc-factor.fresh'], false);
    assert.match(h.values['info.readingsError'], /EOS unavailable/);
    assert.throws(() => parseSeries({data: {'invalid': 2}}, now - 1, now + 1), /invalid series sample/);
});

test('logs missing, stale or invalid EOS charge levels without requiring an ioBroker mapping', async () => {
    const h = harness();
    const device = {id: 'bat1', socKey: 'bat1-soc-factor', measurementKeys: ['bat1-soc-factor']};
    let keys = [];
    let data = {};
    const readings = new EosReadings(h.adapter, {
        measurementKeys: async () => keys,
        predictionKeys: async () => [],
        series: async () => ({data}),
    }, h.controller.config, () => now, () => false);
    await readings.refresh([device]);
    assert.match(h.warnings.pop(), /bat1-soc-factor.*missing/);
    keys = ['bat1-soc-factor'];
    for (const sample of [{}, {'2026-01-01T11:49:59Z': 0.5}, {'2026-01-01T11:59:59Z': 50}]) {
        data = sample;
        await readings.refresh([device]);
        assert.match(h.warnings.pop(), /bat1-soc-factor.*missing, older/);
    }
    data = {'2026-01-01T11:59:59Z': 0.5};
    h.warnings.length = 0;
    await readings.refresh([device]);
    assert.deepEqual(h.warnings, []);
});

test('logs EOS optimization warnings only for the matching plan', async () => {
    const h = harness();
    h.client.optimizationDetails = async () => ({
        energy_management_plan_id: 'plan',
        generated_at: '2026-01-01T11:59:00Z',
        warnings: [{code: 'battery_soc_missing', message: 'No usable state of charge', devices: ['bat1']}],
    });
    await h.controller.publishWarnings(plan());
    assert.ok(h.warnings.some(message => /battery_soc_missing.*No usable state of charge/.test(message)));
});

test('discovers battery SoC and logs missing EOS value without blocking control', async () => {
    const h = harness({eosConfig: {devices: {batteries: {bat1: {
        measurement_keys: ['bat1-soc-factor'],
    }}}}});
    h.client.measurementKeys = async () => ['bat1-soc-factor'];
    h.client.predictionKeys = async () => [];
    h.client.series = async () => ({data: {}});
    await h.controller.cycle();
    if (h.controller.readingsRefresh) {
        await h.controller.readingsRefresh;
    }
    assert.ok(h.warnings.some(message => /bat1-soc-factor.*missing, older/.test(message)));
    assert.equal(h.values['plan.valid'], true);
    assert.equal(h.writes.length, 1);
});

test('shows discovered device settings and valid plan without enabling control', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}, eosConfig: {devices: {
        batteries: {bat1: {device_id: 'bat1', effective_nominal_capacity_wh: 12700, secret: 'private'}},
    }}});
    h.client.optimizationDetails = async () => ({energy_management_plan_id: 'plan',
        generated_at: '2026-01-01T11:59:00Z',
        warnings: [{code: 'battery_soc_missing', message: 'No state of charge', devices: ['bat1']}]});
    await h.controller.createStates();
    await h.controller.cycle();
    assert.deepEqual(JSON.parse(h.values['devices.bat1.settings']), {
        device_id: 'bat1', effective_nominal_capacity_wh: 12700,
    });
    const devicePlan = JSON.parse(h.values['devices.bat1.plan']);
    assert.equal(devicePlan.id, 'plan');
    assert.equal(devicePlan.instructions.length, 3);
    assert.equal(JSON.parse(h.values['plan.warnings']).warnings[0].code, 'battery_soc_missing');
    assert.equal(h.values['plan.warningsError'], '');
    assert.deepEqual(h.writes, []);
});

test('unavailable or mismatched warnings do not break plan control and retain prior warning identity', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}});
    await h.controller.createStates();
    h.values['plan.warnings'] = JSON.stringify({planId: 'old', warnings: []});
    h.client.optimizationDetails = async () => ({energy_management_plan_id: 'different',
        generated_at: '2026-01-01T11:59:00Z', warnings: []});
    await h.controller.cycle();
    assert.match(h.values['plan.warningsError'], /do not match/);
    assert.equal(JSON.parse(h.values['plan.warnings']).planId, 'old');
    assert.equal(h.values['plan.valid'], true);
});

test('plan HTTP 404 gives a useful diagnostic without treating other endpoints as missing plans', async () => {
    const client = new EosClient('http://localhost:8503', 10, async () => ({
        ok: false, status: 404, json: async () => ({}),
    }));
    await assert.rejects(client.plan(), /kein Plan.*API-Endpunkt/);
    await assert.rejects(client.configuration(), /EOS GET \/v1\/config returned HTTP 404/);
});

test('discovery marks removed devices absent, preserves existing objects and reports failures', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}});
    await h.controller.createStates();
    h.objects['devices.old'] = {type: 'device', common: {name: 'Existing name'}};
    h.values['devices.old.present'] = true;
    h.client.configuration = async () => ({devices: {batteries: {new_battery: {}}}});
    await h.controller.discoverDevices();
    assert.equal(h.values['devices.old.present'], false);
    assert.equal(h.objects['devices.old'].common.name, 'Existing name');
    assert.equal(h.values['devices.new_battery.present'], true);
    h.client.configuration = async () => ({devices: {batteries: {'invalid.id': {}}}});
    await assert.rejects(h.controller.discoverDevices(), /cannot be represented safely/);
    assert.equal(h.values['devices.new_battery.present'], true);
    h.controller.nextDeviceDiscovery = 0;
    await h.controller.cycle();
    assert.match(h.values['info.deviceDiscoveryError'], /cannot be represented safely/);
    assert.equal(h.values['plan.valid'], true);
    assert.equal(h.values['devices.new_battery.present'], true);
});

test('device discovery refreshes at most once per minute and retries errors', async () => {
    const h = harness({config: {...config(), controlEnabled: false, devices: []}});
    let time = now;
    let requests = 0;
    h.controller.clock = () => time;
    h.client.configuration = async () => {
        requests++;
        if (requests === 1) { throw new Error('EOS configuration unavailable'); }
        return {devices: {batteries: {bat1: {}}}};
    };
    await h.controller.createStates();
    await h.controller.cycle();
    assert.match(h.values['info.deviceDiscoveryError'], /configuration unavailable/);
    await h.controller.cycle();
    assert.equal(requests, 1);
    time += 60000;
    await h.controller.cycle();
    assert.equal(requests, 2);
    assert.equal(h.values['devices.bat1.present'], true);
    assert.equal(h.values['info.deviceDiscoveryError'], '');
});

test('selects latest active instruction and respects plan end', () => {
    assert.equal(activeInstructions(plan(), now, 900).get('bat1').operation_mode_id, 'SELF_CONSUMPTION');
    assert.throws(() => activeInstructions({...plan(), valid_until: '2026-01-01T12:00:00Z'}, now, 900), /expired/);
    assert.throws(() => activeInstructions({...plan(), generated_at: '2026-01-01T11:00:00Z'}, now, 900), /too old/);
    assert.throws(() => activeInstructions({...plan(), generated_at: '2026-01-01T11:59:00'}, now, 900), /timezone/);
    assert.throws(() => activeInstructions({...plan(), instructions: [plan().instructions[0], plan().instructions[0]]}, now, 900), /simultaneous/);
});

test('sends measurements and writes configured control values', async () => {
    const h = harness();
    await h.controller.createStates();
    await h.controller.cycle();
    assert.deepEqual(h.measurements, [['bat1-soc-factor', 0.5, now]]);
    assert.deepEqual(h.writes, [{id: 'hardware.0.factor', value: 0.5, ack: false}]);
    assert.equal(h.values['plan.valid'], true);
    assert.equal(h.values['devices.bat1.confirmed'], false);
    assert.equal(h.values['devices.bat1.pending'], true);
    h.foreign['hardware.0.factor'].ack = true;
    await h.controller.cycle();
    assert.deepEqual(h.writes[1], {id: 'hardware.0.mode', value: 2, ack: false});
    assert.equal(h.values['devices.bat1.confirmed'], false);
    h.foreign['hardware.0.mode'].ack = true;
    await h.controller.cycle();
    assert.equal(h.values['devices.bat1.confirmed'], true);
    assert.equal(h.values['devices.bat1.pending'], false);
    assert.equal(h.writes.length, 2);
});

test('disabled device control still sends measurements but never writes hardware', async () => {
    const settings = config();
    settings.controlEnabled = false;
    const h = harness({config: settings});
    await h.controller.cycle();
    assert.equal(h.writes.length, 0);
    assert.deepEqual(h.measurements, [['bat1-soc-factor', 0.5, now]]);
    assert.equal(h.values['plan.valid'], true);
});

test('legacy and explicitly disabled mappings never write despite global enablement', async () => {
    for (const enabled of [undefined, false]) {
        const settings = config();
        if (enabled === undefined) {
            Reflect.deleteProperty(settings.devices[0], 'enabled');
        } else {
            settings.devices[0].enabled = enabled;
        }
        const h = harness({config: settings});
        await h.controller.createStates();
        await h.controller.cycle();
        assert.deepEqual(h.writes, []);
        assert.equal(h.values['devices.bat1.pending'], false);
        assert.ok(h.warnings.some(warning => warning.includes('per-device enablement')));
    }
});

test('device control preview validates current plan and targets without writing', async () => {
    const h = harness();
    const time = Date.now();
    h.client.plan = async () => ({
        id: 'preview', generated_at: new Date(time - 1000).toISOString(),
        valid_until: new Date(time + 60000).toISOString(),
        instructions: [instruction('bat1', new Date(time - 1000).toISOString())],
    });
    const result = await previewDeviceControl(h.adapter, h.client, config(), config().devices[0]);
    assert.deepEqual(result.writes, [['hardware.0.factor', 0.5], ['hardware.0.mode', 2]]);
    assert.deepEqual(h.writes, []);
    h.adapter.getForeignObjectAsync = async () => ({type: 'state', common: {write: false, type: 'number'}});
    await assert.rejects(previewDeviceControl(h.adapter, h.client, config(), config().devices[0]), /not writable/);
    assert.deepEqual(h.writes, []);
});

test('factor conversion is used in preview and control and respects hardware limits', async () => {
    const settings = config();
    Object.assign(settings.devices[0], {factorScale: 100, factorOffset: 5});
    const h = harness({config: settings});
    const time = Date.now();
    h.client.plan = async () => ({
        id: 'preview', generated_at: new Date(time - 1000).toISOString(),
        valid_until: new Date(time + 60000).toISOString(),
        instructions: [instruction('bat1', new Date(time - 1000).toISOString())],
    });
    const result = await previewDeviceControl(h.adapter, h.client, settings, settings.devices[0]);
    assert.deepEqual(result.writes[0], ['hardware.0.factor', 55]);
    const commands = await h.controller.prepareCommands(new Map([['bat1', instruction('bat1', '2026-01-01T11:45:00Z')]]));
    assert.deepEqual(commands[0].writes[0], ['hardware.0.factor', 55]);
    const getObject = h.adapter.getForeignObjectAsync;
    h.adapter.getForeignObjectAsync = async id => id === 'hardware.0.factor' ?
        {type: 'state', common: {write: true, type: 'number', min: 0, max: 50}} : getObject(id);
    await assert.rejects(previewDeviceControl(h.adapter, h.client, settings, settings.devices[0]), /outside/);
    assert.deepEqual(h.writes, []);
});

test('control rejects a mode not listed in the target state options', async () => {
    const h = harness();
    const getObject = h.adapter.getForeignObjectAsync;
    h.adapter.getForeignObjectAsync = async id => id === 'hardware.0.mode' ?
        {type: 'state', common: {write: true, type: 'number', states: {'7': 'Other'}}} : getObject(id);
    await h.controller.cycle();
    assert.deepEqual(h.writes, []);
    assert.match(h.values['info.lastError'], /configured options/);
});

test('type detector suggests writable states only for explicitly selected device', async () => {
    const objects = {
        'test.0.device': {_id: 'test.0.device', type: 'device', common: {name: 'Device'}, native: {}},
        'test.0.device.switch': {_id: 'test.0.device.switch', type: 'state',
            common: {name: 'Switch', role: 'switch', type: 'boolean', read: true, write: true}, native: {}},
        'test.0.device.value': {_id: 'test.0.device.value', type: 'state',
            common: {name: 'Value', role: 'value', type: 'number', read: true, write: false}, native: {}},
    };
    const adapter = {
        getForeignObjectAsync: async id => objects[id],
        getForeignObjectsAsync: async () => ({...objects}),
    };
    const found = await detectControlCandidates(adapter, 'test.0.device');
    assert.ok(found.flatMap(control => control.states).some(state => state.id === 'test.0.device.switch'));
    assert.ok(found.flatMap(control => control.states).every(state => state.id !== 'test.0.device.value'));
    await assert.rejects(detectControlCandidates(adapter, 'test.0.*'), /specific/);
    await assert.rejects(detectControlCandidates(adapter, 'test.0.device.switch'), /device or channel/);
});

test('configuration change blocks device control until a different valid plan is reviewed', async () => {
    const current = plan();
    const h = harness({plan: current});
    await h.controller.createStates();
    await h.controller.blockControl();
    await h.controller.rememberControlBaseline();
    await h.controller.cycle();
    assert.equal(h.values['info.controlBlocked'], true);
    assert.equal(h.values['plan.valid'], false);
    assert.deepEqual(h.writes, []);
    assert.equal(JSON.parse(h.values['plan.raw']).id, current.id);
    await assert.rejects(h.controller.resumeControl(), /new EOS plan/);
    current.id = 'new-plan';
    await h.controller.resumeControl();
    assert.equal(h.values['info.controlBlocked'], false);
    await h.controller.cycle();
    assert.equal(h.writes.length, 1);
});

test('blocking control during a state read prevents the pending hardware write', async () => {
    const h = harness();
    const current = plan();
    const commands = await h.controller.prepareCommands(new Map([['bat1', current.instructions[1]]]));
    /** @type {() => void} */
    let releaseRead = () => { throw new Error('Pending state read has not started'); };
    let startedRead;
    const started = new Promise(resolve => { startedRead = resolve; });
    const originalRead = h.adapter.getForeignStateAsync;
    h.adapter.getForeignStateAsync = async id => {
        startedRead();
        await new Promise(resolve => { releaseRead = resolve; });
        return originalRead(id);
    };
    const applying = h.controller.applyCommands(commands, current);
    await started;
    await h.controller.blockControl();
    releaseRead();
    await assert.rejects(applying, /instruction changed/);
    assert.deepEqual(h.writes, []);
    assert.equal(h.values['info.controlBlocked'], true);
});

test('restores a persisted control block on adapter restart', async () => {
    const h = harness();
    h.values['info.controlBlocked'] = true;
    await h.controller.createStates();
    await h.controller.cycle();
    assert.equal(h.controller.controlBlocked, true);
    assert.equal(h.writes.length, 0);
    await assert.rejects(h.controller.resumeControl(), /baseline recorded/);
});

test('control does not require confirmation and unavailable EOS stops writes', async () => {
    const settings = config();
    const h = harness({config: settings});
    await h.controller.cycle();
    assert.equal(h.writes.length, 1);
    assert.equal(h.values['plan.valid'], true);
    const offline = harness({healthError: true});
    await offline.controller.cycle();
    assert.equal(offline.values['info.connection'], false);
    assert.equal(offline.values['plan.valid'], false);
    assert.equal(offline.writes.length, 0);
});

test('invalid or failed configured measurement prevents device control', async () => {
    for (const state of /** @type {Array<{val: number | string, ts: number, q: number} | null>} */ (
        [null, {val: 50, ts: now + 1, q: 0},
            {val: 50, ts: now, q: 1}, {val: '50', ts: now, q: 0}])) {
        const h = harness();
        h.foreign['sensor.0.soc'] = /** @type {typeof h.foreign['sensor.0.soc']} */ (
            /** @type {unknown} */ (state));
        await h.controller.cycle();
        assert.deepEqual(h.measurements, []);
        assert.deepEqual(h.writes, []);
        assert.match(h.values['info.lastError'], /missing, invalid/);
    }
    const h = harness();
    h.client.measurement = async () => { throw new Error('EOS measurement rejected'); };
    await h.controller.cycle();
    assert.deepEqual(h.writes, []);
    assert.match(h.values['info.lastError'], /measurement rejected/);
});

test('unchanged values are sent with the current time without checking source adapter status', async () => {
    const h = harness();
    h.foreign['sensor.0.soc'] = {val: 0, ts: now - 6 * 3600000, q: 0, ack: true};
    Object.assign(h.foreign, {
        'system.adapter.sensor.0.alive': {val: false, q: 0},
        'sensor.0.info.connection': {val: false, q: 0},
    });
    await h.controller.cycle();
    await h.controller.cycle();
    assert.deepEqual(h.measurements, [['bat1-soc-factor', 0, now], ['bat1-soc-factor', 0, now]]);
    assert.equal(h.warnings.filter(warning => warning.includes('sensor.0.soc')).length, 0);
    assert.equal(h.writes.length, 1);
});

test('sends an unchanged alias measurement with the current time', async () => {
    const settings = config();
    settings.measurements[0].stateId = 'alias.0.soc';
    const h = harness({config: settings});
    Object.assign(h.foreign, {'alias.0.soc': {val: 50, ts: now - 3600000, q: 0}});
    await h.controller.publishMeasurements();
    assert.deepEqual(h.measurements, [['bat1-soc-factor', 0.5, now]]);
});

test('unknown mode, unmapped factor and threshold do not write hardware', async () => {
    const p = plan();
    p.instructions[1].operation_mode_id = 'UNKNOWN';
    const unknown = harness({plan: p});
    await unknown.controller.cycle();
    assert.equal(unknown.writes.length, 0);
    assert.match(unknown.values['info.lastError'], /not mapped/);
    const settings = config();
    settings.devices[0].factorState = '';
    const missingFactor = harness({config: settings});
    await missingFactor.controller.cycle();
    assert.equal(missingFactor.writes.length, 0);
    assert.match(missingFactor.values['info.lastError'], /factor/);
    const thresholdPlan = plan();
    thresholdPlan.instructions[1].peak_shaving_threshold_w = 5000;
    const threshold = harness({plan: thresholdPlan});
    await threshold.controller.cycle();
    assert.equal(threshold.writes.length, 0);
    assert.match(threshold.values['info.lastError'], /threshold/);
});

test('does not assume how a peak shaving threshold is reset after restart', async () => {
    const settings = config();
    settings.devices[0].thresholdState = 'hardware.0.threshold';
    const h = harness({config: settings});
    await h.controller.cycle();
    assert.equal(h.writes.length, 0);
    assert.match(h.values['info.lastError'], /reset value/);
});

test('rejects duplicate control outputs', () => {
    const settings = config();
    settings.devices[0].factorState = settings.devices[0].modeState;
    assert.throws(() => validateConfig(settings), /mapped more than once/);
    const loop = config();
    loop.measurements[0].stateId = loop.devices[0].modeState;
    assert.throws(() => validateConfig(loop), /also a device output/);
});

test('does not send a mode when the active instruction changes during execution', async () => {
    const p = plan();
    p.instructions[2].execution_time = '2026-01-01T12:00:01Z';
    const h = harness({plan: p});
    const currentInstruction = p.instructions[1];
    h.controller.clock = () => now;
    const commands = await h.controller.prepareCommands(new Map([['bat1', currentInstruction]]));
    let reads = 0;
    h.controller.clock = () => (++reads === 1 ? now : now + 1000);
    h.foreign['hardware.0.factor'] = {val: 0.5, ack: true, q: 0};
    await assert.rejects(h.controller.applyCommands(commands, p), /instruction changed/);
    assert.deepEqual(h.writes, []);
});

test('HTTP client uses read-only EOS series endpoint and rejects failures', async () => {
    const requests = [];
    const client = new EosClient('http://localhost:8503', 10, async (url, options) => {
        requests.push({url, options});
        return {ok: true, status: 200, json: async () => ({})};
    });
    await client.series('measurement', 'battery soc', now - 1000, now);
    const request = new URL(requests[0].url);
    assert.equal(request.pathname, '/v1/measurement/series');
    assert.equal(request.searchParams.get('key'), 'battery soc');
    assert.equal(request.searchParams.get('processing'), 'raw');
    assert.equal(request.searchParams.get('start_datetime'), '2026-01-01T11:59:59.000Z');
    assert.equal(request.searchParams.get('end_datetime'), '2026-01-01T12:00:00.000Z');
    assert.equal(requests[0].options.method, undefined);
    const broken = new EosClient('http://localhost:8503', 10, async () => ({
        ok: false, status: 503, json: async () => ({}),
    }));
    await assert.rejects(broken.plan(), /HTTP 503/);
    assert.throws(() => new EosClient('http://user:pass@localhost', 10), /without credentials/);
});

test('HTTP client sends measurement key, converted value and source timestamp', async () => {
    const requests = [];
    const client = new EosClient('http://localhost:8503', 10, async (url, options) => {
        requests.push({url, options});
        return {ok: true, status: 200, json: async () => ({})};
    });
    await client.measurement('battery soc', 0.5, now);
    const request = new URL(requests[0].url);
    assert.equal(request.pathname, '/v1/measurement/value');
    assert.equal(request.searchParams.get('key'), 'battery soc');
    assert.equal(request.searchParams.get('value'), '0.5');
    assert.equal(request.searchParams.get('datetime'), '2026-01-01T12:00:00.000Z');
    assert.equal(requests[0].options.method, 'PUT');
});

    test('HTTP client uses documented EOS configuration endpoints and JSON bodies', async () => {
        const requests = [];
        const client = new EosClient('http://localhost:8503', 10, async (url, options) => {
            requests.push({url, options});
            return {ok: true, status: 200, json: async () => ({})};
        });
        await client.configuration();
        await client.openApi();
        await client.updateConfiguration(['devices', 'name with space'], {enabled: true});
        await client.saveConfiguration();
        assert.deepEqual(requests.map(item => [new URL(item.url).pathname, item.options.method || 'GET']), [
            ['/v1/config', 'GET'], ['/openapi.json', 'GET'],
            ['/v1/config/devices/name%20with%20space', 'PUT'], ['/v1/config/file', 'PUT'],
        ]);
        assert.equal(requests[2].options.body, '{"enabled":true}');
        assert.ok(requests.every(item => item.options.signal instanceof AbortSignal));
    });

test('HTTP client validates the EOS measurement key endpoint', async () => {
    /** @type {unknown} */
    let response = ['date_time', 'grid'];
    const requests = [];
    const client = new EosClient('http://localhost:8503', 10, async (url, options) => {
        requests.push({url, options});
        return {ok: true, status: 200, json: async () => response};
    });
    assert.deepEqual(await client.measurementKeys(), ['date_time', 'grid']);
    assert.equal(new URL(requests[0].url).pathname, '/v1/measurement/keys');
    response = {keys: ['grid']};
    await assert.rejects(client.measurementKeys(), /invalid measurement key list/);
    response = ['grid', null];
    await assert.rejects(client.measurementKeys(), /invalid measurement key list/);
    response = [''];
    await assert.rejects(client.measurementKeys(), /invalid measurement key list/);
});

test('built admin remote exposes the measurement component through federation', async () => {
    const url = pathToFileURL(path.join(__dirname, '..', 'admin', 'custom', 'customComponents.mjs'));
    const remote = await import(url.href);
    const modules = {
        react: {createElement() {}},
        '@mui/material': {},
        '@iobroker/gui-components': {DialogSelectID() {}, I18n: {t: value => value}},
        '@iobroker/json-config': {ConfigGeneric: class {}},
    };
    const shared = Object.fromEntries(Object.entries(modules).map(([name, value]) => [
        name, {'1.0.0': {get: () => () => value, loaded: 1, from: 'test', eager: true}},
    ]));
    await remote.init(shared);
    const factory = await remote.get('./Components');
    assert.equal(typeof factory().default.MeasurementEditor, 'function');
    assert.equal(typeof factory().default.DeviceEditor, 'function');
    assert.equal(typeof factory().default.ConfigurationEditor, 'function');
});
