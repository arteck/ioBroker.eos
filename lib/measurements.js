'use strict';

/**
 *
 * @param mappings - Existing measurement mappings.
 * @param keys - Measurement keys reported by EOS.
 */
function mergeMeasurementKeys(mappings, keys) {
    if (!Array.isArray(mappings) || mappings.some(mapping => !mapping || typeof mapping !== 'object' || Array.isArray(mapping))) {
        throw new Error('Current measurement mappings are invalid');
    }
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !key.trim())) {
        throw new Error('EOS returned an invalid measurement key list');
    }
    const measurementKeys = keys.filter(key => key !== 'date_time');
    if (!measurementKeys.length) {
        throw new Error('EOS returned no measurement keys; configure measurement channels or devices in EOS');
    }
    const existing = new Set(mappings.map(mapping => mapping.key));
    const added = [];
    for (const key of measurementKeys) {
        if (!existing.has(key)) {
            added.push({stateId: '', key, factor: 1});
            existing.add(key);
        }
    }
    return added.length ? [...mappings, ...added] : null;
}

module.exports = {mergeMeasurementKeys};
