'use strict';

const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {tests} = require('@iobroker/testing');

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({suite}) {
        suite('Measurement transfer and EOS readings', getHarness => {
            let harness;
            let server;
            let sourceTimestamp;
            const measurements = [];
            before(async () => {
                harness = getHarness();
                server = http.createServer((request, response) => {
                    const url = new URL(request.url, 'http://localhost');
                    let result;
                    if (url.pathname === '/v1/health') {
                        result = {};
                    } else if (url.pathname === '/v1/config') {
                        result = {devices: {batteries: {bat1: {
                            measurement_keys: ['bat1-soc-factor', 'bat1-temperature-degc'],
                        }}}};
                    } else if (url.pathname === '/v1/measurement/value' && request.method === 'PUT') {
                        measurements.push({
                            key: url.searchParams.get('key'),
                            value: Number(url.searchParams.get('value')),
                            timestamp: url.searchParams.get('datetime'),
                        });
                        result = {};
                    } else if (url.pathname === '/v1/energy-management/plan') {
                        const now = Date.now();
                        result = {id: 'integration-plan', generated_at: new Date(now - 1000).toISOString(),
                            valid_until: new Date(now + 600000).toISOString(), instructions: []};
                    } else if (url.pathname === '/v1/energy-management/optimization/solution/OHMRAKEL42') {
                        result = {energy_management_plan_id: 'integration-plan', warnings: []};
                    } else if (url.pathname === '/v1/measurement/keys') {
                        result = ['bat1-soc-factor', 'bat1-temperature-degc'];
                    } else if (url.pathname === '/v1/prediction/keys') {
                        result = ['pvforecast_ac_power'];
                    } else if (url.pathname === '/v1/measurement/series') {
                        const key = url.searchParams.get('key');
                        const last = measurements.filter(item => item.key === key).at(-1);
                        result = {data: last ? {[last.timestamp]: last.value} : {}};
                    } else if (url.pathname === '/v1/prediction/series') {
                        result = {data: {[new Date(Date.now() - 1000).toISOString()]: 500}};
                    } else {
                        response.writeHead(404);
                        response.end();
                        return;
                    }
                    response.writeHead(200, {'Content-Type': 'application/json'});
                    response.end(JSON.stringify(result));
                });
                await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
                await harness.changeAdapterConfig('eos', {native: {
                    eosUrl: `http://127.0.0.1:${server.address().port}`, controlEnabled: false,
                    measurements: [{key: 'bat1-soc-factor', stateId: 'test.0.soc', factor: 0.01}],
                }});
                sourceTimestamp = Date.now() - 6 * 3600000;
                await harness.states.setState('test.0.soc', {val: 50, ack: true, ts: sourceTimestamp});
            });
            after(async () => {
                await harness.stopAdapter();
                await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
            });
            it('sends source SoC and exposes EOS values without hardware control', async function () {
                this.timeout(30000);
                await harness.startAdapterAndWait(true);
                const getState = harness.states.getState.bind(harness.states);
                let updated;
                for (let attempt = 0; attempt < 100; attempt++) {
                    updated = await getState('eos.0.info.readingsUpdated');
                    if (updated?.val) {
                        break;
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                assert.ok(updated?.val, 'EOS readings refresh did not complete');
                assert.equal(measurements[0].key, 'bat1-soc-factor');
                assert.equal(measurements[0].value, 0.5);
                assert.equal((await getState('test.0.soc')).ts, sourceTimestamp);
                assert.ok(Date.parse(measurements[0].timestamp) > sourceTimestamp + 5 * 3600000);
                assert.equal((await getState('eos.0.devices.bat1.measurements.bat1-soc-factor.value')).val, 0.5);
                assert.equal((await getState('eos.0.measurements.bat1-temperature-degc.available')).val, false);
                assert.equal((await getState('eos.0.predictions.pvforecast_ac_power.value')).val, 500);
                assert.equal((await getState('eos.0.plan.valid')).val, true);
                assert.equal((await getState('eos.0.info.lastError')).val, '');
            });
        });
    },
});
