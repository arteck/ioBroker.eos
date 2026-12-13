'use strict';

const {mergeMeasurementKeys} = require('../lib/measurements');

/* eslint-disable jsdoc/check-tag-names */
/**
 * @typedef {object} MeasurementEditorState
 * @property {boolean} loadingKeys - Whether EOS measurement keys are loading.
 * @property {string} error - The current error message.
 * @property {number | null} selectedIndex - The selected measurement mapping.
 */
/* eslint-enable jsdoc/check-tag-names */

/**
 *
 * @param value - Value to process.
 */
function measurementFieldWidth(value) {
    const characters = Array.from(value || '').reduce((width, character) =>
        width + (character.codePointAt(0) > 0x7f ? 2 : 1), 0);
    return `calc(${Math.max(12, Math.ceil(characters * 1.05) + 1)}ch + 32px)`;
}

/**
 *
 * @param React - React library used to construct the editor.
 * @param ConfigGeneric - ioBroker Admin configuration component base class.
 * @param material - Material UI components used by the editor.
 * @param DialogSelectID - ioBroker object selector component.
 * @param I18n - ioBroker translation service.
 */
function createMeasurementEditor(React, ConfigGeneric, material, DialogSelectID, I18n) {
    const h = React.createElement;
    const {Button, TextField, Table, TableBody, TableCell, TableHead, TableRow} = material;

    return class MeasurementEditor extends ConfigGeneric {
        constructor(props) {
            super(props);
            // eslint-disable-next-line jsdoc/check-tag-names
            this.state = /** @type {MeasurementEditorState} */ ({
                ...(this.state || {}), loadingKeys: false, error: '', selectedIndex: null,
            });
            this.loadingKeys = false;
            this.mounted = false;
            this.pendingUpdate = Promise.resolve();
            this.pendingMappings = null;
        }

        async componentDidMount() {
            this.mounted = true;
            try {
                await super.componentDidMount();
                if (this.mounted && this.props.alive) {
                    await this.loadKeys();
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: error instanceof Error ? error.message : String(error)});
                }
            }
        }

        componentDidUpdate(previousProps) {
            if (!previousProps.alive && this.props.alive) {
                void this.loadKeys();
            }
        }

        componentWillUnmount() {
            this.mounted = false;
            if (super.componentWillUnmount) {
                super.componentWillUnmount();
            }
        }

        async loadKeys() {
            if (this.loadingKeys || !this.props.alive) {
                return;
            }
            this.loadingKeys = true;
            this.setState({loadingKeys: true, error: '', selectedIndex: null});
            try {
                await this.pendingUpdate;
                if (!this.mounted) {
                    return;
                }
                const {adapterName, instance, socket} = this.props.oContext;
                const response = await socket.sendTo(`${adapterName}.${instance}`, 'importMeasurementKeys', null);
                if (!response || typeof response !== 'object' || response.error) {
                    throw new Error(response?.error || 'No response from the adapter');
                }
                if (!this.mounted) {
                    return;
                }
                const mappings = mergeMeasurementKeys(this.props.data.measurements, response.keys);
                if (mappings) {
                    await new Promise((resolve, reject) => {
                        Promise.resolve(this.onChange('measurements', mappings, resolve)).catch(reject);
                    });
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: error instanceof Error ? error.message : String(error)});
                }
            } finally {
                this.loadingKeys = false;
                if (this.mounted) {
                    this.setState({loadingKeys: false});
                }
            }
        }

        updateMapping(index, field, value) {
            if (this.loadingKeys) {
                return;
            }
            const mappings = (this.pendingMappings || this.props.data.measurements).map((mapping, i) =>
                i === index ? {...mapping, [field]: value} : mapping);
            this.commitMappings(mappings);
        }

        commitMappings(mappings) {
            this.pendingMappings = mappings;
            this.forceUpdate();
            const update = this.pendingUpdate.then(() => new Promise((resolve, reject) => {
                Promise.resolve(this.onChange('measurements', mappings, resolve)).catch(reject);
            }));
            this.pendingUpdate = update;
            update.then(() => {
                if (this.pendingMappings === mappings) {
                    this.pendingMappings = null;
                    if (this.mounted) {
                        this.forceUpdate();
                    }
                }
            }, error => {
                if (this.pendingUpdate === update) {
                    this.pendingUpdate = Promise.resolve();
                    this.pendingMappings = null;
                }
                if (this.mounted) {
                    this.setState({error: error instanceof Error ? error.message : String(error)});
                }
            });
        }

        removeMapping(index) {
            if (!this.loadingKeys) {
                this.commitMappings((this.pendingMappings || this.props.data.measurements).filter((_mapping, i) => i !== index));
            }
        }

        addMapping() {
            if (!this.loadingKeys) {
                this.commitMappings([...(this.pendingMappings || this.props.data.measurements), {stateId: '', key: '', factor: 1}]);
            }
        }

        render() {
            const rows = this.pendingMappings || this.props.data.measurements || [];
            const locked = this.state.loadingKeys;
            const context = this.props.oContext;
            const selectedIndex = this.state.selectedIndex;
            const label = text => I18n.t(text);
            return h('div', {style: {width: '100%'}},
                h(Button, {onClick: () => void this.loadKeys(), disabled: locked || !this.props.alive},
                    label('Refresh EOS measurement keys')),
                h(Button, {onClick: () => this.addMapping(), disabled: locked}, label('Add measurement')),
                h('p', null, label('Battery charge level: assign the battery SoC state to its -soc-factor key. If the state is in percent (0–100), use factor 0.01; if it is already 0–1, use factor 1. Check the units.')),
                locked ? h('span', null, label('Loading EOS measurement keys')) : null,
                !this.props.alive ? h('div', null, label('Start the adapter instance to load EOS measurement keys')) : null,
                this.state.error ? h('div', {role: 'alert', style: {color: context.theme?.palette?.error?.main}},
                    this.state.error) : null,
                h('div', {style: {width: '100%', overflowX: 'auto'}},
                h(Table, {size: 'small', style: {minWidth: 'max-content', tableLayout: 'auto'}},
                    h(TableHead, null, h(TableRow, null,
                        ...['EOS measurement key', 'ioBroker state ID', 'Factor'].map(text =>
                            h(TableCell, {key: text, style: {whiteSpace: 'nowrap'}}, label(text))))),
                    h(TableBody, null, ...rows.map((mapping, index) => h(TableRow, {key: index},
                        h(TableCell, null, h(TextField, {
                            value: mapping.key || '', disabled: locked, fullWidth: true, size: 'small',
                            style: {minWidth: measurementFieldWidth(mapping.key), fontFamily: 'monospace', fontSize: '1rem'},
                            sx: {'& input': {fontFamily: 'monospace'}},
                            onChange: event => this.updateMapping(index, 'key', event.target.value),
                        })),
                        h(TableCell, null,
                            h('div', {style: {display: 'flex', alignItems: 'center', gap: 4, minWidth: 0}},
                            h(TextField, {
                                value: mapping.stateId || '', disabled: locked, fullWidth: true, size: 'small',
                                style: {minWidth: measurementFieldWidth(mapping.stateId), fontFamily: 'monospace', fontSize: '1rem'},
                                sx: {'& input': {fontFamily: 'monospace'}},
                                onChange: event => this.updateMapping(index, 'stateId', event.target.value),
                            }),
                            h(Button, {disabled: locked, style: {flexShrink: 0},
                                'aria-label': label('Select ioBroker state'),
                                onClick: () => this.setState({selectedIndex: index})}, '...'))),
                        h(TableCell, {style: {width: 1}}, h(TextField, {
                            type: 'number', value: mapping.factor ?? '', disabled: locked, size: 'small',
                            style: {width: 80},
                            onChange: event => this.updateMapping(index, 'factor',
                                event.target.value === '' ? null : Number(event.target.value)),
                        })),
                        h(TableCell, null, h(Button, {
                            disabled: locked, onClick: () => this.removeMapping(index),
                        }, label('Remove')))))))),
                selectedIndex !== null && !locked ? h(DialogSelectID, {
                    imagePrefix: context.imagePrefix === undefined ? '../..' : context.imagePrefix,
                    dialogName: `admin.${context.adapterName}`,
                    themeType: context.themeType, theme: context.theme, types: ['state'],
                    socket: context.socket, selected: rows[selectedIndex]?.stateId || '',
                    onClose: () => this.setState({selectedIndex: null}),
                    onOk: value => {
                        this.updateMapping(selectedIndex, 'stateId', Array.isArray(value) ? value[0] : value);
                        this.setState({selectedIndex: null});
                    },
                }) : null);
        }
    };
}

module.exports = {createMeasurementEditor, measurementFieldWidth};
