'use strict';

/**
 *
 */
class EosClient {
    /**
     *
     * @param baseUrl - Base URL of the EOS API.
     * @param timeoutSeconds - HTTP request timeout in seconds.
     * @param {(
     *   input: string | URL | Request,
     *   init?: RequestInit
     * ) => Promise<
     *   {ok: true, status?: number, json: () => Promise<unknown>} |
     *   {ok: false, status: number, json?: () => Promise<unknown>}
     * >} fetchImpl - Fetch implementation used for HTTP requests.
     */
    constructor(baseUrl, timeoutSeconds, fetchImpl = fetch) {
        const url = new URL(baseUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
            throw new Error('EOS URL must be an HTTP(S) URL without credentials, query, or fragment');
        }
        this.baseUrl = url.href.replace(/\/+$/, '');
        this.timeoutSeconds = timeoutSeconds;
        this.fetch = fetchImpl;
    }

    /**
     *
     * @param path - Requested API or configuration path.
     * @param options - HTTP request options.
     */
    async request(path, options = {}) {
        const response = await this.fetch(`${this.baseUrl}${path}`, {
            ...options,
            signal: AbortSignal.timeout(this.timeoutSeconds * 1000),
        });
        if (!response.ok) {
            const error = Object.assign(
                new Error(`EOS ${options.method || 'GET'} ${path.split('?')[0]} returned HTTP ${response.status}`),
                {status: response.status},
            );
            throw error;
        }
        return response.json();
    }

    /**
     *
     */
    health() {
        return this.request('/v1/health');
    }

    /**
     *
     */
    async plan() {
        try {
            return await this.request('/v1/energy-management/plan');
        } catch (error) {
            if (error instanceof Error && 'status' in error && error.status === 404) {
                throw new Error('EOS-Plan HTTP 404: Noch kein Plan vorhanden oder API-Endpunkt nicht verfügbar. EOS-Version, Optimierungsmodus und EOS-Log prüfen.');
            }
            throw error;
        }
    }

    /**
     *
     */
    optimizationDetails() {
        return this.request('/v1/energy-management/optimization/solution/OHMRAKEL42');
    }

    /**
     * Get the native thermal plan for heat sources.
     */
    thermalPlan() {
        return this.request('/v1/energy-management/thermal-plan');
    }

    /**
     *
     */
    async measurementKeys() {
        const keys = await this.request('/v1/measurement/keys');
        if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !key.trim())) {
            throw new Error('EOS returned an invalid measurement key list');
        }
        return keys;
    }

    /**
     *
     */
    async predictionKeys() {
        const keys = await this.request('/v1/prediction/keys');
        if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string' || !key.trim())) {
            throw new Error('EOS returned an invalid prediction key list');
        }
        return keys;
    }

    /**
     *
     * @param kind - Type of EOS series to request.
     * @param key - EOS measurement or prediction key.
     * @param start - Start of the requested time range in milliseconds.
     * @param end - Exclusive end of the requested time range in milliseconds.
     */
    series(kind, key, start, end) {
        if (!['measurement', 'prediction'].includes(kind)) {
            throw new Error('Invalid EOS series type');
        }
        const query = new URLSearchParams({key, start_datetime: new Date(start).toISOString(),
            end_datetime: new Date(end).toISOString(), processing: 'raw'});
        return this.request(`/v1/${kind}/series?${query}`);
    }

    /**
     *
     */
    configuration() {
        return this.request('/v1/config');
    }

    /**
     *
     */
    openApi() {
        return this.request('/openapi.json');
    }

    /**
     *
     * @param path - Requested API or configuration path.
     * @param value - Value to process.
     */
    updateConfiguration(path, value) {
        const encoded = path.map(segment => encodeURIComponent(segment)).join('/');
        return this.request(`/v1/config/${encoded}`, {
            method: 'PUT',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(value),
        });
    }

    /**
     *
     */
    saveConfiguration() {
        return this.request('/v1/config/file', {method: 'PUT'});
    }

    /**
     *
     * @param key - EOS measurement or prediction key.
     * @param value - Value to process.
     * @param timestamp - Measurement timestamp in milliseconds.
     */
    measurement(key, value, timestamp) {
        const query = new URLSearchParams({key, value: String(value), datetime: new Date(timestamp).toISOString()});
        return this.request(`/v1/measurement/value?${query}`, {method: 'PUT'});
    }
}

module.exports = {EosClient};
