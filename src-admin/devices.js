'use strict';

const {validateConfig} = require('../lib/controller');
const {configuredGroups} = require('../lib/eosDevices');

/* eslint-disable jsdoc/check-tag-names */
/**
 * @typedef {object} DeviceEditorState
 * @property {Array<{key: string, title: string, entries: Array<[string, object]>, thermal?: boolean}>} groups - EOS device groups.
 * @property {string} selected - The selected device group.
 * @property {boolean} loading - Whether EOS configuration is loading.
 * @property {string} error - The current error message.
 * @property {{index: number, field: string} | null} picker - The active state selector.
 * @property {Array<Record<string, unknown>> | null} draftMappings - Unsaved device mappings.
 * @property {boolean} applying - Whether mappings are being applied.
 * @property {string} loadedUrl - The EOS URL used for the loaded configuration.
 * @property {Record<number, string>} roots - User-selected ioBroker device roots.
 * @property {Record<number, Array<{type: string, states: Array<{id: string, name: string, common: object}>}>>} candidates - Detected candidates.
 * @property {Record<number, object>} metadata - Metadata for selected mode states.
 * @property {Record<number, {signature: string, result: object}>} previews - Validated previews.
 * @property {Record<number, string>} newModes - Mode IDs being entered.
 * @property {Record<number, string>} newValues - Mode values being entered.
 * @property {Record<number, string>} newTypes - Types of device values being entered.
 * @property {Record<number, {resourceId: string, modes: string[], generatedAt: string}>} planModes - Modes in the last fetched plan.
 */
/* eslint-enable jsdoc/check-tag-names */

/**
 *
 * @param React - React library used to construct the editor.
 * @param ConfigGeneric - ioBroker Admin configuration component base class.
 * @param material - Material UI components used by the editor.
 * @param DialogSelectID - ioBroker object selector component.
 * @param I18n - ioBroker translation service.
 */
function createDeviceEditor(React, ConfigGeneric, material, DialogSelectID, I18n) {
    const h = React.createElement;
    const {Button, TextField, Tabs, Tab} = material;

    return class DeviceEditor extends ConfigGeneric {
        constructor(props) {
            super(props);
            // eslint-disable-next-line jsdoc/check-tag-names
            this.state = /** @type {DeviceEditorState} */ ({
                ...(this.state || {}), groups: [], selected: 'other', loading: false, error: '', picker: null,
                draftMappings: null, applying: false, loadedUrl: '',
                roots: {}, candidates: {}, metadata: {}, previews: {}, newModes: {}, newValues: {}, newTypes: {}, planModes: {},
            });
            this.mounted = false;
            this.draftSource = null;
            this.draftMappings = null;
            this.applying = false;
        }

        async componentDidMount() {
            this.mounted = true;
            try {
                await super.componentDidMount();
                if (this.mounted && this.props.alive) {
                    await this.reload();
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error), groups: [], selected: 'other'});
                }
            }
        }

        componentDidUpdate(previousProps) {
            if (!previousProps.alive && this.props.alive) {
                void this.reload();
            }
        }

        componentWillUnmount() {
            this.mounted = false;
            super.componentWillUnmount();
        }

        async reload() {
            if (this.state.loading || !this.props.alive) {
                return;
            }
            this.setState({loading: true, error: ''});
            try {
                const {adapterName, instance, socket} = this.props.oContext;
                const eosUrl = this.props.data?.eosUrl;
                const requestTimeout = this.props.data?.requestTimeout;
                if (typeof eosUrl !== 'string' || !eosUrl.trim()) {
                    throw new Error('Enter and save an EOS API URL before loading devices');
                }
                const result = await socket.sendTo(`${adapterName}.${instance}`, 'loadEosConfiguration', {
                    eosUrl: eosUrl.trim(),
                    requestTimeout,
                });
                if (!result || typeof result !== 'object' || result.error) {
                    throw new Error(result?.error || 'No response from the adapter');
                }
                const groups = configuredGroups(result.config);
                if (this.mounted) {
                    const selected = groups.some(group => group.key === this.state.selected)
                        ? this.state.selected : groups[0]?.key || 'other';
                    this.setState({groups, selected, loadedUrl: eosUrl.trim()});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error), loadedUrl: ''});
                }
            } finally {
                if (this.mounted) {
                    this.setState({loading: false});
                }
            }
        }

        commit(mappings) {
            if (this.applying) {
                return;
            }
            if (this.draftSource === null) {
                this.draftSource = JSON.stringify(this.props.data.devices || []);
            }
            this.draftMappings = mappings;
            this.setState({draftMappings: mappings, error: ''});
        }

        async applyMappings() {
            const mappings = this.draftMappings;
            if (!mappings || this.applying) {
                return;
            }
            try {
                if (this.draftSource !== JSON.stringify(this.props.data.devices || [])) {
                    throw new Error('Device mappings changed while editing; discard the draft and try again');
                }
                validateConfig({...this.props.data, devices: mappings.map(mapping => ({...mapping}))});
                this.applying = true;
                this.setState({applying: true, error: ''});
                await new Promise((resolve, reject) => {
                    Promise.resolve(this.onChange('devices', mappings, resolve)).catch(reject);
                });
                this.draftSource = null;
                this.draftMappings = null;
                if (this.mounted) {
                    this.setState({draftMappings: null});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error)});
                }
            } finally {
                this.applying = false;
                if (this.mounted) {
                    this.setState({applying: false});
                }
            }
        }

        update(index, field, value) {
            const mappings = this.draftMappings || this.props.data.devices || [];
            this.commit(mappings.map((mapping, i) => i === index ?
                {...mapping, [field]: value, ...(field === 'enabled' ? {} : {enabled: false})} : mapping));
        }

        signature(mapping) {
            const {enabled: _enabled, parsedModes: _parsedModes, ...rest} = mapping;
            return JSON.stringify(rest);
        }

        deviceProfileHint(resourceId) {
            const group = (this.state.groups || []).find(item =>
                item.entries.some(([id]) => id === resourceId));
            const device = group?.entries.find(([id]) => id === resourceId)?.[1];
            if (!group || !device) {
                return '';
            }
            if (group.key === 'batteries') {
                return 'Battery: map SELF_CONSUMPTION/FORCED_CHARGE/GRID_SUPPORT_EXPORT and use the discharge or charge power ceiling as factor scale.';
            }
            if (group.key === 'electric_vehicles') {
                return 'Vehicle: map IDLE/GRID_SUPPORT_IMPORT and scale the factor to the wallbox or vehicle maximum charging power.';
            }
            if (group.key === 'home_appliances') {
                return `Appliance: map RUN and OFF. The profile consumes ${device.consumption_wh || '?'} Wh per cycle.`;
            }
            if (group.key === 'inverters') {
                return 'Inverter: map PV/grid/battery modes only when the inverter API exposes stable writeable states.';
            }
            if (group.key === 'heat_pumps' || group.thermal) {
                return 'Heat pump: direct live control is not supported by the generic instruction mapping. EOS thermal targets are exposed as read-only plan data.';
            }
            return '';
        }

        async request(command, message) {
            const {adapterName, instance, socket} = this.props.oContext;
            const result = await socket.sendTo(`${adapterName}.${instance}`, command, message);
            if (!result || result.error) {
                throw new Error(result?.error || 'No response from the adapter');
            }
            return result;
        }

        async inspect(index, mapping) {
            try {
                const signature = this.signature(mapping);
                const result = await this.request('previewDeviceControl', {mapping});
                this.checkPlanUrl(result);
                if (this.mounted) {
                    this.setState({previews: {...this.state.previews, [index]: {signature, result}}, error: ''});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error),
                        previews: {...this.state.previews, [index]: null}});
                }
            }
        }

        async detect(index) {
            const root = this.state.roots[index];
            try {
                const result = await this.request('detectControlCandidates', {root});
                if (this.mounted && this.state.roots[index] === root) {
                    this.setState({candidates: {...this.state.candidates, [index]: result.controls}, error: ''});
                }
            } catch (error) {
                if (this.mounted && this.state.roots[index] === root) {
                    this.setState({error: String(error.message || error),
                        candidates: {...this.state.candidates, [index]: []}});
                }
            }
        }

        async loadMetadata(index, id) {
            try {
                const result = await this.request('getControlState', {id});
                if (this.mounted) {
                    const type = result.common.type;
                    this.setState({metadata: {...this.state.metadata, [index]: {id, common: result.common}},
                        newTypes: {...this.state.newTypes, [index]: ['number', 'string', 'boolean'].includes(type) ? type : 'number'},
                        error: ''});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error),
                        metadata: {...this.state.metadata, [index]: null}});
                }
            }
        }

        async loadPlanModes(index, resourceId) {
            try {
                const result = await this.request('getControlModes', {resourceId});
                this.checkPlanUrl(result);
                if (this.mounted) {
                    this.setState({planModes: {...this.state.planModes, [index]: {...result, resourceId}}, error: ''});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error),
                        planModes: {...this.state.planModes, [index]: null}});
                }
            }
        }

        checkPlanUrl(result) {
            const configured = new URL(this.props.data.eosUrl).href.replace(/\/+$/, '');
            if (result.eosUrl !== configured) {
                throw new Error('The active adapter uses a different EOS URL. Save settings and restart before loading the plan.');
            }
        }

        addMode(index, mapping) {
            try {
                const mode = (this.state.newModes[index] || '').trim();
                if (!mode) {
                    throw new Error('Enter an EOS mode ID');
                }
                const modes = JSON.parse(mapping.modes || '{}');
                if (Object.hasOwn(modes, mode)) {
                    throw new Error(`Mode ${mode} is already mapped`);
                }
                const raw = this.state.newValues[index] ?? '';
                const type = this.state.newTypes[index] || 'number';
                let value;
                if (type === 'number') {
                    if (!raw.trim() || !Number.isFinite(Number(raw))) {
                        throw new Error('Enter a valid numeric device value');
                    }
                    value = Number(raw);
                } else if (type === 'boolean') {
                    if (!['true', 'false'].includes(raw)) {
                        throw new Error('Enter true or false for the device value');
                    }
                    value = raw === 'true';
                } else {
                    if (!raw) {
                        throw new Error('Enter a device value');
                    }
                    value = raw;
                }
                this.update(index, 'modes', JSON.stringify({...modes, [mode]: value}));
                this.setState({newModes: {...this.state.newModes, [index]: ''},
                    newValues: {...this.state.newValues, [index]: ''}});
            } catch (error) {
                this.setState({error: String(error.message || error)});
            }
        }

        renderMapping(mapping, index, fixedId) {
            const profileHint = mapping.resourceId ?
                this.deviceProfileHint(mapping.resourceId) : '';
            const fields = [
                ['modeState', 'Operating mode', 'Select the writable state that sets the device operating mode.'],
                ['factorState', 'Operation factor', 'Select the writable state that accepts the converted EOS factor.'],
                ['thresholdState', 'Peak-shaving threshold (optional)', 'Select a writable state only if the device supports this threshold.'],
            ];
            let modes = {};
            try {
                modes = JSON.parse(mapping.modes || '{}');
            } catch {
                modes = {};
            }
            const preview = this.state.previews[index];
            const metadata = this.state.metadata[index];
            const planModes = this.state.planModes[index];
            const root = this.state.roots[index] || '';
            return h('div', {key: index, style: {padding: 8, border: '1px solid #8884'}},
                h('label', null, h('input', {type: 'checkbox', checked: mapping.enabled === true,
                    disabled: this.state.applying,
                    onChange: event => {
                        if (event.target.checked && (!preview || preview.signature !== this.signature(mapping))) {
                            this.setState({error: I18n.t('Preview this mapping before enabling control.')});
                            return;
                        }
                        this.update(index, 'enabled', event.target.checked);
                    }}), I18n.t('Enable control for this device')),
                h('p', null, I18n.t('Changing a mapping disables device control until it is previewed and enabled again.')),
                h('p', null, I18n.t('Device factor = EOS factor × scale + offset. The threshold is sent unchanged. The preview does not write to devices.')),
                h('p', null, I18n.t('Mode and factor states are required for direct control. A configured threshold requires an EOS threshold in the active instruction; no reset value is assumed.')),
                profileHint ? h('p', {role: 'note'}, I18n.t(profileHint)) : null,
                h(TextField, {
                    label: I18n.t('EOS resource ID'), value: mapping.resourceId || '', fullWidth: true,
                    disabled: this.state.applying || fixedId,
                    onChange: event => this.update(index, 'resourceId', event.target.value),
                }),
                h('p', null, I18n.t('Choose writable states from the adapter that controls the device. EOS values are written to these states; measurement states are not control targets.')),
                h('div', {style: {width: '100%', overflowX: 'auto'}},
                    h('table', {style: {width: '100%', minWidth: 650, borderCollapse: 'collapse'}},
                        h('thead', null, h('tr', null,
                            h('th', {style: {textAlign: 'left'}}, I18n.t('EOS control value')),
                            h('th', {style: {textAlign: 'left'}}, I18n.t('Writable ioBroker state')))),
                        h('tbody', null, ...fields.map(([field, label, help]) =>
                            h('tr', {key: field},
                                h('td', {style: {verticalAlign: 'middle', paddingRight: 12}},
                                    h('strong', null, I18n.t(label)), h('div', null, I18n.t(help))),
                                h('td', null, h('div', {style: {display: 'flex', alignItems: 'center', gap: 4, minWidth: 0}},
                                    h(TextField, {
                                        label: I18n.t(label), value: mapping[field] || '', fullWidth: true, size: 'small',
                                        style: {minWidth: 0}, disabled: this.state.applying,
                                        onChange: event => this.update(index, field, event.target.value),
                                    }),
                                    h(Button, {disabled: this.state.applying, style: {flexShrink: 0},
                                        'aria-label': I18n.t('Select ioBroker state'),
                                        onClick: () => this.setState({picker: {index, field}})}, '...')))))))),
                h('div', {style: {display: 'flex', gap: 4}},
                    h(TextField, {type: 'number', label: I18n.t('Factor scale'),
                        value: mapping.factorScale === undefined ? 1 : mapping.factorScale ?? '',
                        disabled: this.state.applying,
                        onChange: event => this.update(index, 'factorScale',
                            event.target.value === '' ? null : Number(event.target.value))}),
                    h(TextField, {type: 'number', label: I18n.t('Factor offset'),
                        value: mapping.factorOffset === undefined ? 0 : mapping.factorOffset ?? '',
                        disabled: this.state.applying,
                        onChange: event => this.update(index, 'factorOffset',
                            event.target.value === '' ? null : Number(event.target.value))})),
                h('h5', null, I18n.t('EOS mode mappings')),
                h('p', null, I18n.t('Enter the exact EOS mode ID and the device value defined by the hardware.')),
                h(Button, {disabled: !mapping.resourceId || !this.props.alive,
                    onClick: () => void this.loadPlanModes(index, mapping.resourceId)}, I18n.t('Load modes from current plan')),
                planModes && planModes.resourceId === mapping.resourceId ? h('div', null,
                    h('p', null, `${I18n.t('Modes seen in this plan (not necessarily all possible modes)')}: ${planModes.generatedAt}`),
                    ...planModes.modes.map(mode => h(Button, {key: mode,
                        onClick: () => this.setState({newModes: {...this.state.newModes, [index]: mode}})}, mode))) : null,
                h('div', {style: {width: '100%', overflowX: 'auto'}},
                    h('table', {style: {width: '100%', minWidth: 400, borderCollapse: 'collapse'}},
                        h('thead', null, h('tr', null,
                            ...['EOS mode ID', 'Device value', ''].map(label =>
                                h('th', {key: label, style: {textAlign: 'left'}}, I18n.t(label))))),
                        h('tbody', null, ...Object.entries(modes).map(([mode, value]) => h('tr', {key: mode},
                            h('td', null, mode), h('td', null, JSON.stringify(value)),
                            h('td', null, h(Button, {disabled: this.state.applying, onClick: () => {
                                const next = {...modes};
                                delete next[mode];
                                this.update(index, 'modes', JSON.stringify(next));
                            }}, I18n.t('Remove')))))))),
                h('div', {style: {display: 'flex', gap: 4}},
                    h(TextField, {label: I18n.t('EOS mode ID'), value: this.state.newModes[index] || '',
                        onChange: event => this.setState({newModes: {...this.state.newModes, [index]: event.target.value}})}),
                    h('select', {'aria-label': I18n.t('Device value type'), value: this.state.newTypes[index] || 'number',
                        onChange: event => this.setState({newTypes: {...this.state.newTypes, [index]: event.target.value}})},
                        ...['number', 'string', 'boolean'].map(type => h('option', {key: type, value: type}, type))),
                    h(TextField, {label: I18n.t('Device value'), value: this.state.newValues[index] || '',
                        onChange: event => this.setState({newValues: {...this.state.newValues, [index]: event.target.value}})}),
                    h(Button, {disabled: this.state.applying, onClick: () => this.addMode(index, mapping)}, I18n.t('Add mode'))),
                h(Button, {disabled: !mapping.modeState || !this.props.alive,
                    onClick: () => void this.loadMetadata(index, mapping.modeState)}, I18n.t('Show mode state metadata')),
                metadata && metadata.id === mapping.modeState ? h('pre', {style: {whiteSpace: 'pre-wrap'}},
                    JSON.stringify(metadata.common, null, 2)) : null,
                metadata && metadata.id === mapping.modeState && metadata.common.states ?
                    h('div', null, ...Object.entries(metadata.common.states).map(([value, name]) =>
                        h(Button, {key: value, onClick: () => this.setState({
                            newValues: {...this.state.newValues, [index]: value},
                        })}, `${value}: ${typeof name === 'string' ? name : JSON.stringify(name)}`))) : null,
                h('h5', null, I18n.t('Find ioBroker candidates')),
                h('p', null, I18n.t('Enter a device or channel ID. Detection suggests candidates only; verify their meaning before assigning.')),
                h('div', {style: {display: 'flex', gap: 4}},
                    h(TextField, {label: I18n.t('ioBroker device or channel ID'), value: root, fullWidth: true,
                        onChange: event => this.setState({roots: {...this.state.roots, [index]: event.target.value},
                            candidates: {...this.state.candidates, [index]: []}})}),
                    h(Button, {style: {flexShrink: 0}, 'aria-label': I18n.t('Select ioBroker device or channel'),
                        onClick: () => this.setState({picker: {index, field: 'root'}})}, '...'),
                    h(Button, {disabled: !root || !this.props.alive, onClick: () => void this.detect(index)}, I18n.t('Detect'))),
                ...(this.state.candidates[index] || []).flatMap(control => control.states.map(state =>
                    h('div', {key: `${control.type}:${state.id}`},
                        h('span', null, `${control.type} / ${state.name}: ${state.id} ` +
                            `(${state.common.type || '?'}${state.common.role ? `, ${state.common.role}` : ''}` +
                            `${state.common.unit ? `, ${state.common.unit}` : ''})`),
                        ...[['modeState', 'Use as mode'], ['factorState', 'Use as factor'],
                            ['thresholdState', 'Use as threshold']].map(([field, label]) =>
                            h(Button, {key: field, disabled: this.state.applying ||
                                (field !== 'modeState' && state.common.type !== 'number'),
                            onClick: () => this.update(index, field, state.id)}, I18n.t(label)))))),
                this.state.candidates[index]?.length === 0 ? h('p', null, I18n.t('No writable candidates found. Manual selection is still available.')) : null,
                h(Button, {disabled: this.state.applying || !this.props.alive,
                    onClick: () => void this.inspect(index, mapping)}, I18n.t('Preview current instruction')),
                preview && preview.signature === this.signature(mapping) ?
                    h('div', {role: 'status'},
                        h('p', null, `${I18n.t('Plan generated at')}: ${preview.result.generatedAt}`),
                        h('p', null, `${I18n.t('EOS mode ID')}: ${preview.result.instruction.operation_mode_id}`),
                        ...preview.result.targets.map(target => h('p', {key: target.id},
                            `${target.id} ← ${JSON.stringify(target.value)} ${target.unit || ''} (${target.type}` +
                            `${target.min == null ? '' : `, min: ${target.min}`}` +
                            `${target.max == null ? '' : `, max: ${target.max}`})`))) : null,
                h(Button, {disabled: this.state.applying, onClick: () => {
                    this.commit((this.draftMappings || this.props.data.devices || []).filter((_item, i) => i !== index));
                    this.setState({roots: {}, candidates: {}, metadata: {}, previews: {}, newModes: {}, newValues: {}, newTypes: {}, planModes: {}});
                }}, I18n.t('Remove')));
        }

        addMapping(id, device = null, groupKey = '') {
            const mappings = this.draftMappings || this.props.data.devices || [];
            let factorScale = 1;
            let modes = '{}';
            if (groupKey === 'electric_vehicles') {
                factorScale = Number(device?.effective_max_ac_charge_power_w ||
                    device?.effective_nominal_power_w || device?.effective_max_power_w || 1);
            } else if (groupKey === 'batteries') {
                factorScale = Number(device?.effective_max_discharge_power_w ||
                    device?.effective_nominal_power_w || device?.effective_max_power_w || 1);
            } else if (groupKey === 'home_appliances') {
                factorScale = Number(device?.consumption_wh || 1);
                modes = '{"RUN":true,"OFF":false}';
            } else if (groupKey === 'inverters') {
                factorScale = Number(device?.effective_nominal_power_w ||
                    device?.effective_max_ac_charge_power_w || device?.effective_max_power_w || 1);
            }
            this.commit([...mappings, {resourceId: id, enabled: false, modeState: '', modes,
                factorState: '', factorScale, factorOffset: 0, thresholdState: ''}]);
        }

        render() {
            const {groups, selected, loading, picker} = this.state;
            const mappings = this.state.draftMappings || this.props.data.devices || [];
            const context = this.props.oContext;
            const ids = new Set(groups.flatMap(group => group.entries.map(([id]) => id)));
            const group = groups.find(item => item.key === selected);
            const other = mappings.map((mapping, index) => ({mapping, index}))
                .filter(item => !ids.has(item.mapping.resourceId));
            const selectedMapping = picker && mappings[picker.index];
            return h('div', {style: {width: '100%'}},
                h(Button, {disabled: loading || !this.props.alive, onClick: () => void this.reload()},
                    I18n.t('Load EOS devices')),
                this.state.error ? h('p', {role: 'alert'}, this.state.error) : null,
                this.state.loadedUrl ? h('p', {role: 'status'}, `${I18n.t('EOS devices loaded from')  } ${  this.state.loadedUrl}`) : null,
                h('p', null, I18n.t('Configure exact device modes and states; EOS device detection does not enable control.')),
                this.state.draftMappings ? h('div', null,
                    h('p', {role: 'status'}, I18n.t('Device mapping changes are a draft until applied and saved in ioBroker.')),
                    h(Button, {disabled: this.state.applying, onClick: () => void this.applyMappings()}, I18n.t('Apply device mappings')),
                    h(Button, {disabled: this.state.applying, onClick: () => {
                        this.draftSource = null;
                        this.draftMappings = null;
                        this.setState({draftMappings: null, error: '', picker: null});
                    }}, I18n.t('Discard device mapping draft'))) : null,
                h(Tabs, {value: selected, onChange: (_event, value) => this.setState({selected: value}),
                    variant: 'scrollable', scrollButtons: 'auto'},
                ...groups.map(item => h(Tab, {key: item.key, value: item.key, label: I18n.t(item.title)})),
                h(Tab, {value: 'other', label: I18n.t('Other mappings')})),
                group ? group.entries.map(([id, device]) => {
                    const matches = mappings.map((mapping, index) => ({mapping, index}))
                        .filter(item => item.mapping.resourceId === id);
                    return h('div', {key: id},
                        h('h4', null, id),
                        group.thermal ? h('p', null, I18n.t('Heat sources are displayed only; this adapter does not implement thermal-plan control.')) : null,
                        h('details', null, h('summary', null, I18n.t('EOS device settings')),
                            h('pre', {style: {whiteSpace: 'pre-wrap'}}, JSON.stringify(device, null, 2))),
                        matches.length ? matches.map(item => this.renderMapping(item.mapping, item.index, true)) :
                            !group.thermal ? h(Button, {disabled: this.state.applying,
                                onClick: () => this.addMapping(id, device, group.key)},
                                I18n.t('Add device mapping')) : null);
                }) : other.map(item => this.renderMapping(item.mapping, item.index, false)),
                picker && selectedMapping ? h(DialogSelectID, {
                    imagePrefix: context.imagePrefix === undefined ? '../..' : context.imagePrefix,
                    dialogName: `admin.${context.adapterName}`, themeType: context.themeType, theme: context.theme,
                    types: picker.field === 'root' ? ['device', 'channel'] : ['state'], socket: context.socket,
                    selected: picker.field === 'root' ? this.state.roots[picker.index] || '' : selectedMapping[picker.field] || '',
                    onClose: () => this.setState({picker: null}),
                    onOk: value => {
                        const selected = Array.isArray(value) ? value[0] : value;
                        if (picker.field === 'root') {
                            this.setState({roots: {...this.state.roots, [picker.index]: selected},
                                candidates: {...this.state.candidates, [picker.index]: []}});
                        } else {
                            this.update(picker.index, picker.field, selected);
                        }
                        this.setState({picker: null});
                    },
                }) : null);
        }
    };
}

module.exports = {configuredGroups, createDeviceEditor};
