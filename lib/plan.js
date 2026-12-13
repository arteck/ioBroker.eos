'use strict';

const SUPPORTED_TYPES = new Set(['FRBCInstruction', 'DDBCInstruction', 'OMBCInstruction']);

function parseTime(value, name) {
    if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:\d\d)$/i.test(value)) {
        throw new Error(`${name} must include a timezone`);
    }
    const time = Date.parse(value);
    if (!Number.isFinite(time)) {
        throw new Error(`${name} is invalid`);
    }
    return time;
}

/**
 *
 * @param plan - EOS energy management plan.
 * @param now - Current time in milliseconds.
 * @param maxAgeSeconds - Maximum permitted plan age in seconds.
 */
function activeInstructions(plan, now, maxAgeSeconds) {
    if (!plan || typeof plan !== 'object' || !Array.isArray(plan.instructions)) {
        throw new Error('EOS plan has no instruction list');
    }
    const generated = parseTime(plan.generated_at, 'generated_at');
    if (generated > now || now - generated > maxAgeSeconds * 1000) {
        throw new Error('EOS plan is in the future or too old');
    }
    if (plan.valid_from != null && parseTime(plan.valid_from, 'valid_from') > now) {
        throw new Error('EOS plan is not active yet');
    }
    if (plan.valid_until != null && parseTime(plan.valid_until, 'valid_until') <= now) {
        throw new Error('EOS plan has expired');
    }
    const latest = new Map();
    for (const instruction of plan.instructions) {
        if (!instruction || typeof instruction.resource_id !== 'string' || !instruction.resource_id) {
            throw new Error('EOS instruction has no resource_id');
        }
        const time = parseTime(instruction.execution_time, 'execution_time');
        if (time > now) {
            continue;
        }
        const previous = latest.get(instruction.resource_id);
        if (previous && previous.time === time) {
            throw new Error(`Multiple simultaneous instructions for ${instruction.resource_id}`);
        }
        if (!previous || time > previous.time) {
            latest.set(instruction.resource_id, {instruction, time});
        }
    }
    return new Map([...latest].map(([resource, entry]) => {
        const instruction = entry.instruction;
        if (!SUPPORTED_TYPES.has(instruction.type)) {
            throw new Error(`Unsupported instruction type ${instruction.type} for ${resource}`);
        }
        if (instruction.abnormal_condition === true) {
            throw new Error(`Instruction for ${resource} reports an abnormal condition`);
        }
        if (typeof instruction.operation_mode_id !== 'string' || !instruction.operation_mode_id ||
            typeof instruction.operation_mode_factor !== 'number' ||
            !Number.isFinite(instruction.operation_mode_factor) ||
            instruction.operation_mode_factor < 0 || instruction.operation_mode_factor > 1) {
            throw new Error(`Invalid instruction for ${resource}`);
        }
        if (instruction.peak_shaving_threshold_w != null &&
            (typeof instruction.peak_shaving_threshold_w !== 'number' ||
             !Number.isFinite(instruction.peak_shaving_threshold_w) || instruction.peak_shaving_threshold_w < 0)) {
            throw new Error(`Invalid peak shaving threshold for ${resource}`);
        }
        return [resource, instruction];
    }));
}

module.exports = {activeInstructions};
