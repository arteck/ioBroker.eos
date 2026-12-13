'use strict';

const React = require('react');
const material = require('@mui/material');
const {DialogSelectID, I18n} = require('@iobroker/gui-components');
const {ConfigGeneric} = require('@iobroker/json-config');
const {createMeasurementEditor} = require('./measurements');
const {createConfigurationEditor} = require('./configuration');
const {createDeviceEditor} = require('./devices');

module.exports = {default: {
    MeasurementEditor: createMeasurementEditor(React, ConfigGeneric, material, DialogSelectID, I18n),
    ConfigurationEditor: createConfigurationEditor(React, ConfigGeneric, material, I18n),
    DeviceEditor: createDeviceEditor(React, ConfigGeneric, material, DialogSelectID, I18n),
}};
