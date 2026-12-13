'use strict';

const Ajv = require('ajv').default;
const {checkConfigurationChange, schemaAtPath} = require('./eosSettings');

/**
 *
 * @param client - EOS API client.
 * @param request - Requested configuration operation.
 */
async function validateConfigurationChange(client, request) {
    const {path, expected, value} = request || {};
    if (value === undefined) {
        throw new Error('A configuration value is required');
    }
    const {openApi} = await checkConfigurationChange(client, path, expected, value);
    const field = schemaAtPath(openApi, path, true);
    const ajv = new Ajv({allErrors: true, strict: false, validateFormats: false});
    const validate = ajv.compile({...field, components: openApi.components});
    if (!validate(value)) {
        return {valid: false, errors: (validate.errors || []).map(error => ({
            path: error.instancePath || '/', keyword: error.keyword,
            message: error.message, params: error.params,
        }))};
    }
    return {valid: true, errors: []};
}

module.exports = {validateConfigurationChange};
