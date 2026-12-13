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
                            valid_until: new Date(now + 600000).toISOString(), instructions: [{
                                resource_id: 'bat1', type: 'FRBCInstruction',
                                execution_time: new Date(now - 1000).toISOString(),
                                operation_mode_id: 'SELF_CONSUMPTION', operation_mode_factor: 1,
                                peak_shaving_threshold_w: null,
                            }]};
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
            it('detects control candidates and previews writes without controlling hardware', async function () {
                this.timeout(15000);
                await harness.objects.setObject('test.0.device', {
                    type: 'device', common: {name: 'Test device'}, native: {},
                });
                await harness.objects.setObject('test.0.device.mode', {
                    type: 'state', common: {name: 'Mode', type: 'number', role: 'level.mode',
                        read: true, write: true, states: {'2': 'Self consumption'}}, native: {},
                });
                await harness.objects.setObject('test.0.device.factor', {
                    type: 'state', common: {name: 'Factor', type: 'number', role: 'level',
                        read: true, write: true, min: 0, max: 1}, native: {},
                });
                /** @typedef {{controls?: unknown[], modes?: string[], writes?: Array<Array<string | number>>}} Response */
                /** @type {new (executor: (resolve: (value: Response) => void) => void) => Promise<Response>} */
                const ResponsePromise = Promise;
                const send = (command, message) => new ResponsePromise(resolve =>
                    harness.sendTo('eos.0', command, message, resolve));
                const detected = await send('detectControlCandidates', {root: 'test.0.device'});
                assert.ok(Array.isArray(detected.controls));
                const modes = await send('getControlModes', {resourceId: 'bat1'});
                assert.deepEqual(modes.modes, ['SELF_CONSUMPTION']);
                const preview = await send('previewDeviceControl', {mapping: {
                    resourceId: 'bat1', modeState: 'test.0.device.mode',
                    factorState: 'test.0.device.factor', thresholdState: '',
                    modes: '{"SELF_CONSUMPTION":2}', enabled: false,
                }});
                assert.deepEqual(preview.writes, [['test.0.device.factor', 1], ['test.0.device.mode', 2]]);
                assert.equal(await harness.states.getState('test.0.device.mode'), null);
                assert.equal(await harness.states.getState('test.0.device.factor'), null);
            });
        });
    },
});
