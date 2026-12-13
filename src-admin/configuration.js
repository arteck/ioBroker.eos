'use strict';

const {schemaAtPath, isSecret, configurationHints} = require('../lib/eosSettings');

/* eslint-disable jsdoc/check-tag-names */
/**
 * @typedef {object} ConfigurationEdit
 * @property {string[]} path - Configuration path segments.
 * @property {unknown} expected - Value previously read from EOS.
 * @property {Record<string, unknown>} schema - Schema for the edited value.
 * @property {boolean} secret - Whether the value must remain masked.
 * @property {string} text - User-edited JSON or scalar text.
 */

/**
 * @typedef {object} ConfigurationEditorState
 * @property {boolean} loading - Whether a configuration request is in progress.
 * @property {string} error - The current error message.
 * @property {string} notice - The current status message.
 * @property {Record<string, unknown> | null} config - Loaded EOS configuration.
 * @property {Record<string, unknown> | null} openApi - Loaded EOS API schema.
 * @property {string} section - The selected configuration section.
 * @property {ConfigurationEdit | null} editing - The active configuration draft.
 * @property {boolean} controlBlocked - Whether device control is blocked.
 */
/* eslint-enable jsdoc/check-tag-names */

const SECTION_LABELS = new Set(['general', 'cache', 'database', 'ems', 'logging', 'devices', 'thermal',
    'measurement', 'optimization', 'prediction', 'presence', 'elecfee', 'elecprice', 'feedintariff',
    'load', 'pvforecast', 'weather', 'server', 'utils', 'adapter', 'eosdash']);

/**
 *
 * @param React - React library used to construct the editor.
 * @param ConfigGeneric - ioBroker Admin configuration component base class.
 * @param material - Material UI components used by the editor.
 * @param I18n - ioBroker translation service.
 */
function createConfigurationEditor(React, ConfigGeneric, material, I18n) {
    const h = React.createElement;
    const {Button, TextField, Tabs, Tab} = material;

    return class ConfigurationEditor extends ConfigGeneric {
        constructor(props) {
            super(props);
            // eslint-disable-next-line jsdoc/check-tag-names
            this.state = /** @type {ConfigurationEditorState} */ ({
                ...(this.state || {}), loading: false, error: '', notice: '', config: null,
                openApi: null, section: '', editing: null, controlBlocked: false,
            });
            this.mounted = false;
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
                    this.setState({error: String(error.message || error)});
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

        async send(command, data) {
            const {socket, adapterName, instance} = this.props.oContext;
            const response = await socket.sendTo(`${adapterName}.${instance}`, command, data);
            if (!response || typeof response !== 'object') {
                throw new Error('No response from the adapter');
            }
            return response;
        }

        async reload() {
            if (this.state.loading || !this.props.alive) {
                return;
            }
            this.setState({loading: true, error: '', notice: ''});
            try {
                const response = await this.send('getEosConfiguration', null);
                if (response.error) {
                    throw new Error(response.error);
                }
                if (this.mounted) {
                    const sections = Object.keys(response.config);
                    this.setState({config: response.config, openApi: response.openApi,
                        section: sections.includes(this.state.section) ? this.state.section : sections[0] || '',
                        controlBlocked: response.controlBlocked, editing: null});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error)});
                }
            } finally {
                if (this.mounted) {
                    this.setState({loading: false});
                }
            }
        }

        beginEdit(path, value, schema) {
            const secret = isSecret(path[path.length - 1]) || schema.format === 'password';
            this.setState({editing: {path, expected: value, schema, secret,
                text: secret ? '' : typeof value === 'string' ? value : JSON.stringify(value)}, notice: '', error: ''});
        }

        editValue(edit) {
            try {
                return edit.secret || edit.schema.type === 'string' ? edit.text : JSON.parse(edit.text);
            } catch {
                throw new Error(I18n.t('Enter a valid JSON value'));
            }
        }

        formatSchemaError(error) {
            const labels = {
                type: 'Expected type', enum: 'Value is not one of the allowed values',
                minimum: 'Minimum', maximum: 'Maximum',
                exclusiveMinimum: 'Must be greater than', exclusiveMaximum: 'Must be less than',
                minLength: 'Minimum length', maxLength: 'Maximum length',
                minItems: 'Minimum number of items', maxItems: 'Maximum number of items',
                required: 'Required property missing', pattern: 'Value does not match the required pattern',
                anyOf: 'Value does not match any allowed schema',
            };
            const detail = error.params?.limit ?? error.params?.type ?? error.params?.missingProperty;
            const text = labels[error.keyword] ? I18n.t(labels[error.keyword]) : error.message;
            return `${error.path || '/'}: ${text}${detail === undefined ? '' : `: ${detail}`}`;
        }

        async validate() {
            const edit = this.state.editing;
            if (!edit || this.state.loading || !this.props.alive) {
                return;
            }
            let value;
            try {
                value = this.editValue(edit);
            } catch (error) {
                this.setState({error: error.message, notice: ''});
                return;
            }
            this.setState({loading: true, error: '', notice: ''});
            try {
                const response = await this.send('validateEosConfiguration', {
                    path: edit.path, expected: edit.expected, value,
                });
                if (response.error) {
                    throw new Error(response.error);
                }
                if (response.valid !== true && response.valid !== false) {
                    throw new Error('Invalid validation response from the adapter');
                }
                if (this.mounted) {
                    if (response.valid) {
                        this.setState({notice: I18n.t('Schema check passed. EOS-specific rules, formats and dependencies are not checked; EOS validates again when saving.')});
                    } else {
                        const errors = Array.isArray(response.errors) ?
                            response.errors.map(error => this.formatSchemaError(error)).join('\n') : '';
                        this.setState({error: `${I18n.t('Schema check failed')}: ${errors}`});
                    }
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error)});
                }
            } finally {
                if (this.mounted) {
                    this.setState({loading: false});
                }
            }
        }

        async save() {
            const edit = this.state.editing;
            if (!edit || this.state.loading) {
                return;
            }
            let value;
            try {
                value = this.editValue(edit);
            } catch (error) {
                this.setState({error: error.message, notice: ''});
                return;
            }
            if (!window.confirm(I18n.t('Apply this EOS setting and save the current EOS configuration? Device control will be blocked.'))) {
                return;
            }
            this.setState({loading: true, error: '', notice: ''});
            try {
                const response = await this.send('updateEosConfiguration', {
                    path: edit.path, expected: edit.expected, value,
                });
                if (!this.mounted) {
                    return;
                }
                this.setState({controlBlocked: response.controlBlocked ?? this.state.controlBlocked, editing: null});
                let resultError = '';
                if (response.error || !response.persisted) {
                    resultError = `${I18n.t(response.applied
                        ? 'Change applied, but saving or plan protection failed'
                        : 'Change failed or its result is unknown')}: ${response.error || ''}`;
                    this.setState({error: resultError});
                } else {
                    this.setState({notice: I18n.t('Saved in EOS. Changes usually apply at runtime; some settings may require an EOS restart. Review a new plan before resuming device control.')});
                }
                try {
                    const refreshed = await this.send('getEosConfiguration', null);
                    if (refreshed.error) {
                        throw new Error(refreshed.error);
                    }
                    if (this.mounted) {
                        this.setState({config: refreshed.config, openApi: refreshed.openApi,
                            controlBlocked: refreshed.controlBlocked});
                    }
                } catch (error) {
                    if (this.mounted) {
                        this.setState({error: `${resultError ? `${resultError}; ` : ''}${I18n.t('Could not reload EOS configuration')}: ${String(error.message || error)}`});
                    }
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error), editing: null});
                }
            } finally {
                if (this.mounted) {
                    this.setState({loading: false});
                }
            }
        }

        async resume() {
            if (this.state.loading || !window.confirm(I18n.t('Have you reviewed the new EOS plan and want to resume device control?'))) {
                return;
            }
            this.setState({loading: true, error: '', notice: ''});
            try {
                const response = await this.send('resumeDeviceControl', null);
                if (response.error) {
                    throw new Error(response.error);
                }
                if (this.mounted) {
                    this.setState({controlBlocked: false, notice: I18n.t('Device control is unlocked')});
                }
            } catch (error) {
                if (this.mounted) {
                    this.setState({error: String(error.message || error)});
                }
            } finally {
                if (this.mounted) {
                    this.setState({loading: false});
                }
            }
        }

        renderValue(path, value) {
            let schema = null;
            try {
                schema = schemaAtPath(this.state.openApi, path);
            } catch {
                // EOS does not describe this output field as writable.
            }
            const name = path[path.length - 1];
            const isObject = value && typeof value === 'object' && !Array.isArray(value);
            const edit = this.state.editing;
            const active = edit?.path.join('/') === path.join('/');
            if (isObject && !active) {
                return h('details', {key: path.join('/'), open: path.length === 1,
                    style: {margin: '8px 0', border: '1px solid #8888', borderRadius: 4}},
                h('summary', {style: {cursor: 'pointer', padding: '10px 12px', fontWeight: 'bold',
                    backgroundColor: '#8882', borderRadius: 3}}, name),
                    schema ? h(Button, {disabled: this.state.loading || !this.props.alive,
                        onClick: () => this.beginEdit(path, value, schema)}, I18n.t('Edit object as JSON')) : null,
                    ...Object.entries(value).map(([key, item]) => this.renderValue([...path, key], item)));
            }
            const display = value === null ? I18n.t('Not set') : typeof value === 'string' ? value : JSON.stringify(value);
            return h('div', {key: path.join('/'), style: {padding: 8, borderBottom: '1px solid #8884'}},
                h('strong', null, name), schema?.description ? h('div', null, schema.description) : null,
                active && edit ? h('div', null,
                    h(TextField, {
                        fullWidth: true, multiline: !edit.secret && schema.type !== 'string',
                        type: edit.secret ? 'password' : 'text',
                        value: edit.text, disabled: this.state.loading,
                        onChange: event => this.setState({editing: {...edit, text: event.target.value},
                            error: '', notice: ''}),
                    }),
                    h(Button, {disabled: this.state.loading || !this.props.alive,
                        onClick: () => void this.validate()}, I18n.t('Check value')),
                    h(Button, {disabled: this.state.loading, onClick: () => void this.save()}, I18n.t('Save in EOS')),
                    h(Button, {disabled: this.state.loading,
                        onClick: () => this.setState({editing: null, error: '', notice: ''})}, I18n.t('Cancel'))) :
                    h('div', null, display, schema ? h(Button, {
                        disabled: this.state.loading || !this.props.alive,
                        onClick: () => this.beginEdit(path, value, schema),
                    }, I18n.t('Edit')) : h('small', null, ` (${I18n.t('Read only')})`)));
        }

        render() {
            const {config, section, loading, controlBlocked} = this.state;
            return h('div', {style: {width: '100%'}},
                h('p', null, I18n.t('EOS settings are applied and saved separately from ioBroker settings.')),
                h(Button, {disabled: loading || !this.props.alive, onClick: () => void this.reload()}, I18n.t('Refresh EOS configuration')),
                controlBlocked ? h(Button, {disabled: loading || !this.props.alive, onClick: () => void this.resume()},
                    I18n.t('Resume device control')) : null,
                controlBlocked ? h('p', {role: 'status'}, I18n.t('Device control is blocked until a new plan has been reviewed.')) : null,
                this.state.error ? h('p', {role: 'alert', style: {whiteSpace: 'pre-wrap'}}, this.state.error) : null,
                this.state.notice ? h('p', {role: 'status'}, this.state.notice) : null,
                config ? configurationHints(config).map(hint => h('p', {key: hint, role: 'status'}, I18n.t(hint))) : null,
                loading ? h('p', null, I18n.t('Loading')) : null,
                config && section ? h(React.Fragment, null,
                    h(Tabs, {value: section, onChange: (_event, value) =>
                        this.setState({section: value, editing: null, error: '', notice: ''}),
                        variant: 'scrollable', scrollButtons: 'auto'},
                    ...Object.keys(config).map(key => h(Tab, {key, value: key, disabled: loading,
                        label: SECTION_LABELS.has(key) ? I18n.t(`EOS section ${key}`) : key}))),
                    this.renderValue([section], config[section])) : null);
        }
    };
}

module.exports = {createConfigurationEditor};
