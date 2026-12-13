'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const config = require('../admin/jsonConfig.json');

test('npm package includes the admin component entry and its JavaScript chunks', () => {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const options = {cwd: path.join(__dirname, '..'), encoding: 'utf8'};
    const output = process.platform === 'win32'
        ? execFileSync(process.env.ComSpec, ['/d', '/s', '/c', 'npm pack --dry-run --json'], options)
        : execFileSync(npm, ['pack', '--dry-run', '--json'], options);
    const files = new Set(JSON.parse(output)[0].files.map(file => file.path));
    for (const section of Object.values(config.items)) {
        for (const item of Object.values(section.items)) {
            if (item.type === 'custom') {
                assert.ok(files.has(`admin/${item.url}`), `${item.url} is missing from the package`);
            }
        }
    }
    assert.ok([...files].some(file => /^admin\/custom\/\d+\.mjs$/.test(file)),
        'admin component chunk is missing from the package');
});
