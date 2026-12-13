'use strict';

/**
 *
 * @param series - EOS time series response.
 * @param start - Start of the requested time range in milliseconds.
 * @param end - Exclusive end of the requested time range in milliseconds.
 */
function parseSeries(series, start, end) {
    if (!series || typeof series.data !== 'object' || !series.data || Array.isArray(series.data)) {
        throw new Error('EOS returned an invalid series');
    }
    return Object.entries(series.data).map(([timestamp, value]) => {
        const time = Date.parse(timestamp);
        if (!/(?:Z|[+-]\d\d:\d\d)$/i.test(timestamp) || !Number.isFinite(time) ||
            (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) ||
            (typeof value === 'number' && !Number.isFinite(value))) {
            throw new Error('EOS returned an invalid series sample');
        }
        return {timestamp, time, value};
    }).filter(sample => sample.time >= start && sample.time < end && sample.value !== null)
        .sort((a, b) => a.time - b.time);
}

/**
 *
 */
class EosReadings {
    /**
     *
     * @param adapter - ioBroker adapter instance.
     * @param client - EOS API client.
     * @param config - Configuration to use.
     * @param clock - Function returning the current time in milliseconds.
     * @param isStopping - Function indicating whether the adapter is stopping.
     */
    constructor(adapter, client, config, clock, isStopping) {
        this.adapter = adapter;
        this.client = client;
        this.config = config;
        this.clock = clock;
        this.isStopping = isStopping;
    }

    /**
     *
     */
    async createStates() {
        for (const id of ['measurements', 'predictions']) {
            await this.adapter.setObjectNotExistsAsync(id, {type: 'channel', common: {name: id}, native: {}});
        }
        for (const [id, name, role] of [
            ['info.readingsError', 'EOS readings refresh error', 'text'],
            ['info.readingsUpdated', 'Last complete EOS readings refresh', 'date'],
        ]) {
            await this.adapter.setObjectNotExistsAsync(id, {
                type: 'state', common: {name, type: 'string', role, read: true, write: false}, native: {},
            });
        }
    }

    /**
     *
     * @param base - Base ioBroker object ID.
     * @param key - EOS measurement or prediction key.
     * @param prediction - Whether the channel contains a prediction.
     */
    async ensureChannel(base, key, prediction) {
        await this.adapter.setObjectNotExistsAsync(base, {
            type: 'channel', common: {name: key}, native: {eosKey: key},
        });
        const fields = [
            ['value', 'Last EOS value at or before refresh time', 'mixed', 'value'],
            ['timestamp', 'Timestamp of last EOS value', 'string', 'date'],
            ['available', 'Value available at last refresh', 'boolean', 'indicator'],
            ['error', 'Last refresh error for this EOS key', 'string', 'text'],
            ['updated', 'Time this EOS key was last refreshed', 'string', 'date'],
            [prediction ? 'series' : 'fresh', prediction ? 'EOS forecast series' : 'Measurement is within maximum age',
                prediction ? 'string' : 'boolean', prediction ? 'json' : 'indicator'],
        ];
        for (const [id, name, type, role] of fields) {
            await this.adapter.setObjectNotExistsAsync(`${base}.${id}`, {
                type: 'state', common: {name, type, role, read: true, write: false}, native: {},
            });
        }
    }

    /**
     *
     * @param kind - Type of EOS series to request.
     * @param devices - Discovered EOS devices and their measurement keys.
     */
    async refreshKind(kind, devices) {
        const now = this.clock();
        const prediction = kind === 'prediction';
        const start = now - (prediction ? 24 * 3600000 : Math.max(24 * 3600000, this.config.maxMeasurementAge * 1000));
        const end = now + (prediction ? 48 * 3600000 : 1);
        const keys = await (prediction ? this.client.predictionKeys() : this.client.measurementKeys());
        const tasks = [...new Set(keys)].filter(key => key !== 'date_time');
        if (tasks.length > 500) {
            throw new Error(`EOS returned too many ${kind} keys (${tasks.length})`);
        }
        if (!prediction) {
            for (const device of devices) {
                if (device.socKey && !tasks.includes(device.socKey)) {
                    this.adapter.log.warn(`EOS measurement key ${device.socKey} for ${device.id} is missing; the state of charge cannot be checked.`);
                }
            }
        }
        const errors = [];
        for (let offset = 0; offset < tasks.length; offset += 5) {
            if (this.isStopping()) {
                return errors;
            }
            const batch = tasks.slice(offset, offset + 5);
            const results = await Promise.allSettled(batch.map(async key => {
                if (!/^[A-Za-z0-9_-]+$/.test(key)) {
                    throw new Error('key cannot be represented safely in ioBroker');
                }
                const roots = [`${prediction ? 'predictions' : 'measurements'}.${key}`];
                if (!prediction) {
                    for (const device of devices) {
                        if (device.measurementKeys.includes(key)) {
                            roots.push(`devices.${device.id}.measurements.${key}`);
                        }
                    }
                }
                for (const base of roots) {
                    if (base.startsWith('devices.')) {
                        const parent = base.slice(0, base.lastIndexOf('.'));
                        await this.adapter.setObjectNotExistsAsync(parent, {
                            type: 'channel', common: {name: 'EOS measurements'}, native: {},
                        });
                    }
                    await this.ensureChannel(base, key, prediction);
                }
                let response;
                let samples;
                try {
                    response = await this.client.series(kind, key, start, end);
                    samples = parseSeries(response, start, end);
                } catch (error) {
                    if (!this.isStopping()) {
                        for (const base of roots) {
                            await this.adapter.setStateAsync(`${base}.available`, false, true);
                            if (!prediction) {
                                await this.adapter.setStateAsync(`${base}.fresh`, false, true);
                            }
                            await this.adapter.setStateAsync(`${base}.error`,
                                error instanceof Error ? error.message : String(error), true);
                        }
                    }
                    throw error;
                }
                const latest = samples.filter(sample => sample.time <= now).at(-1);
                if (this.isStopping()) {
                    return;
                }
                if (!prediction && devices.some(device => device.socKey === key) &&
                    (!latest || now - latest.time > this.config.maxMeasurementAge * 1000 ||
                    typeof latest.value !== 'number' || latest.value < 0 || latest.value > 1)) {
                    this.adapter.log.warn(`EOS measurement ${key} is missing, older than the adapter's maximum measurement age, or not a valid 0-1 state of charge. Check the EOS measurement source.`);
                }
                for (const base of roots) {
                    await this.adapter.setStateAsync(`${base}.value`, latest?.value ?? null, true);
                    await this.adapter.setStateAsync(`${base}.timestamp`, latest?.timestamp ?? '', true);
                    await this.adapter.setStateAsync(`${base}.available`, Boolean(latest), true);
                    await this.adapter.setStateAsync(`${base}.error`, '', true);
                    await this.adapter.setStateAsync(`${base}.updated`, new Date(now).toISOString(), true);
                    if (prediction) {
                        await this.adapter.setStateAsync(`${base}.series`,
                            JSON.stringify(Object.fromEntries(samples.map(sample => [sample.timestamp, sample.value]))), true);
                    } else {
                        await this.adapter.setStateAsync(`${base}.fresh`,
                            Boolean(latest && now - latest.time <= this.config.maxMeasurementAge * 1000), true);
                    }
                }
            }));
            results.forEach((result, index) => {
                if (result.status === 'rejected') {
                    const error = result.reason;
                    errors.push(`${kind} ${batch[index]}: ${error instanceof Error ? error.message : String(error)}`);
                }
            });
        }
        return errors;
    }

    /**
     *
     * @param devices - Discovered EOS devices and their measurement keys.
     */
    async refresh(devices) {
        const errors = [];
        for (const kind of ['measurement', 'prediction']) {
            try {
                errors.push(...await this.refreshKind(kind, devices));
            } catch (error) {
                errors.push(`${kind}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
        if (this.isStopping()) {
            return;
        }
        if (errors.length) {
            const message = errors.join('; ');
            this.adapter.log.warn(`EOS readings refresh failed: ${message}`);
            await this.adapter.setStateAsync('info.readingsError', message, true);
        } else {
            await this.adapter.setStateAsync('info.readingsUpdated', new Date(this.clock()).toISOString(), true);
            await this.adapter.setStateAsync('info.readingsError', '', true);
        }
    }
}

module.exports = {EosReadings, parseSeries};
