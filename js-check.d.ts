declare namespace ioBroker {
    interface AdapterConfig {
        eosUrl: string;
        pollInterval: number;
        requestTimeout: number;
        maxPlanAge: number;
        maxMeasurementAge: number;
        controlEnabled: boolean;
        measurements: Array<{stateId: string; key: string; factor: number}>;
        devices: Array<{
            resourceId: string;
            enabled?: boolean;
            modeState: string;
            modes: string;
            factorState: string;
            factorScale?: number;
            factorOffset?: number;
            thresholdState: string;
        }>;
    }
}

declare namespace NodeJS {
    interface ProcessEnv {
        ComSpec: string;
    }
}

declare module 'react' {
    /** React namespace used by the Admin entry point. */
    const React: {createElement: (...args: unknown[]) => unknown};
    export = React;
}

declare module '@mui/material' {
    /** Material UI component exports used by the Admin entry point. */
    const material: Record<string, unknown>;
    export = material;
}

declare module '@iobroker/gui-components' {
    export const DialogSelectID: unknown;
    /** ioBroker translation service. */
    export const I18n: {t(key: string): string};
}

declare module '@iobroker/json-config' {
    /** ioBroker Admin configuration base class. */
    export class ConfigGeneric {
        /** Creates the Admin component base class. */
        constructor(props: unknown);
        /** Component props. */
        props: object;
        /** Component state. */
        state: object;
        /** Updates component state. */
        setState(state: object): void;
        /** Runs after mounting. */
        componentDidMount(): void | Promise<void>;
        /** Runs before unmounting. */
        componentWillUnmount(): void;
        /** Persists an Admin configuration value. */
        onChange(attribute: string, value: unknown, callback?: () => void): void;
        /** Forces a render. */
        forceUpdate(): void;
    }
}

declare module 'node:child_process' {
    /**
     * Executes a process and returns its UTF-8 output.
     *
     * @param file - Executable path.
     * @param args - Process arguments.
     * @param options - Working directory and output encoding.
     * @param options.cwd - Process working directory.
     * @param options.encoding - Output encoding.
     */
    export function execFileSync(
        file: string,
        args: readonly string[],
        options: {cwd: string; encoding: string},
    ): string;
}

interface PromiseConstructor {
    /** Constructs a promise resolved without a value. */
    new (executor: (resolve: () => void, reject: (reason?: unknown) => void) => void): Promise<void>;
}

/**
 * Runs before the test suite.
 *
 * @param callback - Setup function.
 */
declare function before(callback: () => unknown): void;
/**
 * Runs after the test suite.
 *
 * @param callback - Teardown function.
 */
declare function after(callback: () => unknown): void;
/**
 * Defines a test case.
 *
 * @param title - Test description.
 * @param callback - Test function.
 */
declare function it(
    title: string,
    callback: (this: {timeout(milliseconds: number): void}) => unknown,
): void;
