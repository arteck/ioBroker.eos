'use strict';

const path = require('node:path');
const {container: {ModuleFederationPlugin}} = require('webpack');

module.exports = {
    mode: 'production',
    entry: {},
    experiments: {outputModule: true},
    output: {
        path: path.resolve(__dirname, 'admin', 'custom'),
        publicPath: 'auto',
        module: true,
        chunkFilename: '[id].mjs',
    },
    plugins: [
        new ModuleFederationPlugin({
            name: 'EosAdmin',
            filename: 'customComponents.mjs',
            library: {type: 'module'},
            exposes: {'./Components': './src-admin/components.js'},
            shared: {
                react: {singleton: true, requiredVersion: false, import: false},
                '@mui/material': {singleton: true, requiredVersion: false, import: false},
                '@iobroker/gui-components': {singleton: true, requiredVersion: false, import: false},
                '@iobroker/json-config': {singleton: true, requiredVersion: false, import: false},
            },
        }),
    ],
};
