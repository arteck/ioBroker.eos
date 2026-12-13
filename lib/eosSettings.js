'use strict';

const SECRET_NAMES = new Set(['token', 'access_token', 'api_key', 'apikey', 'password', 'passwd',
    'secret', 'dsn', 'sesskey', 'eosdash_sesskey']);
const SECRET_SUFFIXES = ['_token', '_password', '_secret', '_api_key', '_apikey', '_sesskey'];
const INVALID_SEGMENTS = new Set(['.', '..', '__proto__', 'prototype', 'constructor']);

/**
 *
 * @param name - Field name to inspect.
 */
function isSecret(name) {
    const key = name.toLowerCase();
    return SECRET_NAMES.has(key) || SECRET_SUFFIXES.some(suffix => key.endsWith(suffix));
}

/**
 *
 * @param value - Value to process.
 * @param schema - Schema describing the value.
 * @param schemas - OpenAPI component schemas.
 */
function redact(value, schema = {}, schemas = {}) {
    const resolved = resolveSchema(schema, schemas) || schema;
    if (Array.isArray(value)) {
        return value.map(item => redact(item, resolved?.items, schemas));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => {
            const child = resolved?.properties?.[key] || resolved?.additionalProperties;
            const childSchema = resolveSchema(child, schemas) || child;
            return [key, (isSecret(key) || child?.format === 'password' || childSchema?.format === 'password') &&
                item != null && item !== '' ? '***' : redact(item, child, schemas)];
        }));
    }
    return value;
}

/**
 *
 * @param schema - Schema describing the value.
 * @param schemas - OpenAPI component schemas.
 */
function resolveSchema(schema, schemas) {
    const seen = new Set();
    while (schema && typeof schema === 'object') {
        if (typeof schema.$ref === 'string') {
            const prefix = '#/components/schemas/';
            if (!schema.$ref.startsWith(prefix) || seen.has(schema.$ref)) {
                return null;
            }
            seen.add(schema.$ref);
            schema = schemas[schema.$ref.slice(prefix.length)];
        } else if (Array.isArray(schema.anyOf)) {
            const candidates = schema.anyOf.filter(item => item.type !== 'null');
            if (candidates.length !== 1) {
                return null;
            }
            schema = candidates[0];
        } else {
            return schema;
        }
    }
    return null;
}

/**
 *
 * @param openApi - EOS OpenAPI schema.
 * @param path - Requested API or configuration path.
 * @param raw - Whether to return the unresolved field schema.
 */
function schemaAtPath(openApi, path, raw = false) {
    if (!Array.isArray(path) || !path.length || path.some(segment =>
        typeof segment !== 'string' || !segment || segment.includes('/') || INVALID_SEGMENTS.has(segment))) {
        throw new Error('Invalid EOS configuration path');
    }
    const schemas = openApi?.components?.schemas;
    let schema = openApi?.paths?.['/v1/config']?.put?.requestBody?.content?.['application/json']?.schema;
    if (!schemas || !schema) {
        throw new Error('EOS does not provide a supported configuration schema');
    }
    for (const segment of path) {
        if (schema?.readOnly) {
            throw new Error('EOS configuration path is not editable');
        }
        schema = resolveSchema(schema, schemas);
        if (!schema || schema.readOnly) {
            throw new Error('EOS configuration path is not editable');
        }
        if (schema.type === 'array' && /^\d+$/.test(segment)) {
            schema = schema.items;
        } else if (schema.properties && Object.hasOwn(schema.properties, segment)) {
            schema = schema.properties[segment];
        } else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
            schema = schema.additionalProperties;
        } else {
            throw new Error('EOS configuration path is not in the writable schema');
        }
    }
    const field = schema;
    schema = resolveSchema(schema, schemas);
    if (!schema || schema.readOnly || field?.readOnly) {
        throw new Error('EOS configuration path is not editable');
    }
    return raw ? field : {...schema, ...field};
}

/**
 *
 * @param config - Configuration to use.
 * @param path - Requested API or configuration path.
 */
function valueAtPath(config, path) {
    let value = config;
    for (const segment of path) {
        if (!value || typeof value !== 'object' || !Object.hasOwn(value, segment)) {
            throw new Error('EOS configuration path is not present');
        }
        value = value[segment];
    }
    return value;
}

function hasSecretFields(value, schema, schemas = {}) {
    const resolved = resolveSchema(schema, schemas) || schema;
    if (Array.isArray(value)) {
        return value.some(item => hasSecretFields(item, resolved?.items, schemas));
    }
    return Boolean(value && typeof value === 'object' && Object.entries(value).some(([key, item]) => {
        const child = resolved?.properties?.[key] || resolved?.additionalProperties;
        const childSchema = resolveSchema(child, schemas) || child;
        return isSecret(key) || child?.format === 'password' || childSchema?.format === 'password' ||
            item === '***' || hasSecretFields(item, child, schemas);
    }));
}

function containsExpected(actual, expected) {
    if (Array.isArray(expected)) {
        return Array.isArray(actual) && actual.length === expected.length &&
            expected.every((item, index) => containsExpected(actual[index], item));
    }
    if (expected && typeof expected === 'object') {
        return Boolean(actual && typeof actual === 'object' && !Array.isArray(actual) &&
            Object.entries(expected).every(([key, value]) =>
                Object.hasOwn(actual, key) && containsExpected(actual[key], value)));
    }
    return actual === expected;
}

/**
 *
 * @param config - Configuration to use.
 */
function configurationHints(config) {
    const hints = [];
    if (config.ems?.mode === 'PREDICTION') {
        hints.push('EOS prediction mode updates forecasts but does not generate a new optimization plan.');
    } else if (config.ems?.mode === 'DISABLED') {
        hints.push('EOS energy management is disabled; automatic optimization does not run.');
    }
    if (config.general && Object.hasOwn(config.general, 'latitude') && Object.hasOwn(config.general, 'longitude') &&
        (config.general.latitude == null || config.general.longitude == null)) {
        hints.push('EOS location is incomplete');
    }
    if (config.elecprice && Object.hasOwn(config.elecprice, 'provider') && !config.elecprice.provider) {
        hints.push('No EOS electricity price provider is selected');
    }
    if (config.load && Object.hasOwn(config.load, 'provider') && !config.load.provider) {
        hints.push('No EOS load forecast provider is selected');
    }
    for (const [group, field] of [['batteries', 'effective_nominal_capacity_wh'],
        ['electric_vehicles', 'effective_nominal_capacity_wh'], ['inverters', 'effective_nominal_power_w']]) {
        const devices = config.devices?.[group];
        if (devices && typeof devices === 'object') {
            for (const [id, device] of Object.entries(devices)) {
                if (device && Object.hasOwn(device, field) && device[field] == null) {
                    hints.push(`${id}: ${field} is not set`);
                }
            }
        }
    }
    return hints;
}

function redactConfiguration(config, openApi) {
    const schemas = openApi.components.schemas;
    const paths = openApi.paths['/v1/config'];
    const output = paths.get.responses?.['200']?.content?.['application/json']?.schema;
    const input = paths.put?.requestBody?.content?.['application/json']?.schema;
    return redact(redact(config, output, schemas), input, schemas);
}

/**
 *
 * @param client - EOS API client.
 */
async function loadConfiguration(client) {
    const [config, openApi] = await Promise.all([client.configuration(), client.openApi()]);
    if (!config || typeof config !== 'object' || Array.isArray(config) ||
        !openApi?.components?.schemas || !openApi?.paths?.['/v1/config']?.get) {
        throw new Error('EOS returned an invalid configuration or OpenAPI schema');
    }
    return {config: redactConfiguration(config, openApi), openApi};
}

/**
 *
 * @param client - EOS API client.
 * @param path - Requested API or configuration path.
 * @param expected - Previously observed configuration value.
 * @param value - Value to process.
 */
async function checkConfigurationChange(client, path, expected, value) {
    const {config, openApi} = await loadConfiguration(client);
    const schema = schemaAtPath(openApi, path);
    const current = valueAtPath(config, path);
    if (JSON.stringify(current) !== JSON.stringify(expected)) {
        throw new Error('EOS configuration changed since it was loaded; reload before saving');
    }
    if (hasSecretFields(current, schema, openApi.components.schemas) ||
        hasSecretFields(value, schema, openApi.components.schemas)) {
        throw new Error('Edit secret fields individually, not as part of a larger object');
    }
    return {openApi, schema};
}

/**
 *
 * @param client - EOS API client.
 * @param controller - Device controller responsible for the control lock.
 * @param request - Requested configuration operation.
 */
async function updateConfiguration(client, controller, request) {
    const {path, expected, value} = request || {};
    if (value === undefined) {
        throw new Error('A configuration value is required');
    }
    const {openApi, schema} = await checkConfigurationChange(client, path, expected, value);
    await controller.blockControl();
    let applied = false;
    let persisted = false;
    let error = '';
    try {
        const updated = await client.updateConfiguration(path, value);
        const actual = valueAtPath(redactConfiguration(updated, openApi), path);
        const secret = isSecret(path[path.length - 1]) || schema.format === 'password';
        const expected = secret && value ? '***' : value;
        if (!containsExpected(actual, expected) || (secret && value === '***')) {
            throw new Error('EOS accepted the update but returned a different value; inspect the configuration before saving');
        }
        applied = true;
        await client.saveConfiguration();
        persisted = true;
    } catch (failure) {
        error = failure instanceof Error ? failure.message : String(failure);
    }
    try {
        await controller.rememberControlBaseline();
    } catch (failure) {
        const text = failure instanceof Error ? failure.message : String(failure);
        error = `${error ? `${error}; ` : ''}Could not record plan baseline: ${text}`;
    }
    return {applied, persisted, controlBlocked: true, error};
}

module.exports = {isSecret, redact, resolveSchema, schemaAtPath, valueAtPath, configurationHints,
    loadConfiguration, checkConfigurationChange, updateConfiguration};
