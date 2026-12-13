'use strict';

const GROUPS = [
    ['inverters', 'Inverters'],
    ['batteries', 'Batteries'],
    ['electric_vehicles', 'Electric vehicles'],
    ['home_appliances', 'Home appliances'],
    ['heat_sources', 'Heat sources'],
];

/**
 *
 * @param config - Configuration to use.
 * @returns {Array<{key: string, title: string, entries: Array<[string, object]>, thermal?: boolean}>} The supported EOS device groups.
 */
function configuredGroups(config) {
    const devices = config?.devices;
    if (!devices || typeof devices !== 'object' || Array.isArray(devices)) {
        throw new Error('EOS configuration does not contain supported device collections');
    }
    const groups = GROUPS.flatMap(([key, title]) => {
        const collection = devices[key];
        if (collection == null) {
            return [];
        }
        const entries = Array.isArray(collection)
            ? collection.map(item => createDeviceEntry(item?.device_id, item))
            : typeof collection === 'object' ? Object.entries(collection).map(([id, value]) => createDeviceEntry(id, value)) : null;
        if (!entries || entries.some(([id, value]) => typeof id !== 'string' || !id || !value ||
            typeof value !== 'object' || Array.isArray(value))) {
            throw new Error(`Unsupported EOS device collection: ${key}`);
        }
        if (key === 'heat_sources') {
            const heatPumps = entries.filter(([_id, value]) => value.kind === 'heat_pump');
            const otherSources = entries.filter(([_id, value]) => value.kind !== 'heat_pump');
            return [
                ...(heatPumps.length ? [{key: 'heat_pumps', title: 'Heat pumps', entries: heatPumps, thermal: true}] : []),
                ...(otherSources.length ? [{key, title, entries: otherSources, thermal: true}] : []),
            ];
        }
        return entries.length ? [{key, title, entries}] : [];
    });
    const ids = groups.flatMap(group => group.entries.map(([id]) => id));
    if (new Set(ids).size !== ids.length) {
        throw new Error('EOS device IDs are not unique across device types');
    }
    return groups;
}

/**
 * @param {string} id - The EOS device identifier.
 * @param {object} value - The EOS device configuration.
 * @returns {[string, object]} The device identifier and its configuration.
 */
function createDeviceEntry(id, value) {
    return [id, value];
}

module.exports = {configuredGroups};
