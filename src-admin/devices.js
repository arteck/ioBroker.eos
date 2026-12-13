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
            this.commit(mappings.map((mapping, i) => i === index ? {...mapping, [field]: value} : mapping));
        }

        renderMapping(mapping, index, fixedId) {
            const fields = [['resourceId', 'EOS resource ID'], ['modeState', 'Mode state ID'],
                ['modes', 'Mode values (JSON object)'], ['factorState', 'Factor state ID'],
                ['thresholdState', 'Threshold state ID (optional)']];
            return h('div', {key: index, style: {padding: 8, border: '1px solid #8884'}},
                ...fields.map(([field, label]) => h('div', {key: field,
                    style: {display: 'flex', alignItems: 'center', gap: 4, minWidth: 0}},
                    h(TextField, {
                        label: I18n.t(label), value: mapping[field] || '', fullWidth: true,
                        style: {minWidth: 0},
                        disabled: this.state.applying || (field === 'resourceId' && fixedId),
                        onChange: event => this.update(index, field, event.target.value),
                    }),
                    field.endsWith('State') ? h(Button, {
                        disabled: this.state.applying, style: {flexShrink: 0},
                        'aria-label': I18n.t('Select ioBroker state'),
                        onClick: () => this.setState({picker: {index, field}}),
                    }, '...') : null)),
                h(Button, {disabled: this.state.applying, onClick: () => this.commit((this.draftMappings || this.props.data.devices || [])
                    .filter((_item, i) => i !== index))}, I18n.t('Remove')));
        }

        addMapping(id) {
            const mappings = this.draftMappings || this.props.data.devices || [];
            this.commit([...mappings, {resourceId: id, modeState: '', modes: '{}', factorState: '', thresholdState: ''}]);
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
                            !group.thermal ? h(Button, {disabled: this.state.applying, onClick: () => this.addMapping(id)},
                                I18n.t('Add device mapping')) : null);
                }) : other.map(item => this.renderMapping(item.mapping, item.index, false)),
                picker && selectedMapping ? h(DialogSelectID, {
                    imagePrefix: context.imagePrefix === undefined ? '../..' : context.imagePrefix,
                    dialogName: `admin.${context.adapterName}`, themeType: context.themeType, theme: context.theme,
                    types: ['state'], socket: context.socket, selected: selectedMapping[picker.field] || '',
                    onClose: () => this.setState({picker: null}),
                    onOk: value => {
                        this.update(picker.index, picker.field, Array.isArray(value) ? value[0] : value);
                        this.setState({picker: null});
                    },
                }) : null);
        }
    };
}

module.exports = {configuredGroups, createDeviceEditor};
