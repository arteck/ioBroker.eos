# ioBroker.eos

JavaScript adapter connecting ioBroker to a separately running Akkudoktor EOS
server. EOS plans device operation; the adapter reads EOS data and, only when
explicitly enabled, writes configured ioBroker states. It does not send
measurements to EOS.

## Setup

1. Configure EOS and its devices, measurement keys and automatic optimization.
   The API URL normally ends in port `8503`; it is not the EOS dashboard port.
2. Configure the API URL, polling interval, request timeout, maximum plan age
   and maximum measurement age in the adapter's connection tab.
3. Save the connection settings and start the adapter instance. Configure
   measurement sources independently in EOS; the adapter only reads EOS data.
   Old ioBroker-to-EOS measurement mappings are ignored and are no longer sent.
4. The running adapter automatically discovers EOS devices from its saved
   connection, independently of device control and plan availability. It creates
   `devices.<EOS ID>` objects with read-only `type` and `present` states. `present`
   describes the last successful discovery, not current connectivity; removed
   devices remain as objects with `present=false`. Discovery runs on startup
   and at most once per minute thereafter. `info.deviceDiscoveryUpdated` and
   `info.deviceDiscoveryError` report discovery status. On a failed discovery,
   existing presence values and the last successful timestamp are retained.
   IDs containing characters
   other than letters, digits, `_` and `-` cannot be represented and cause
   discovery to report an error rather than create ambiguous IDs.
   No device mappings are needed to view discovered devices.
   The adapter also reads available EOS measurements under `measurements` and
   forecasts under `predictions`. Device measurements are additionally shown
   under `devices.<EOS ID>.measurements` when EOS explicitly lists the key for
   the device. Each key has a read-only `value`, source `timestamp`,
   `available`, `error` and last successful `updated` timestamp. Measurements
   also have `fresh`, evaluated at refresh time using `maxMeasurementAge`.
   Forecasts have a JSON `series` with source timestamps; `value` is merely
   the last sample at or before refresh, not a measured value. Empty series
   produce `available=false` and a null value, not zero. Values are retained
   when a request fails, with `available=false`; when EOS is unreachable,
   check `info.connection` and timestamps because previous flags can be stale.
   A refresh runs in the background at most every five minutes and requests
   up to five series concurrently, independently of device control. The
   measurement window covers at least the previous 24 hours, while forecasts
   cover the previous 24 and next 48 hours. `info.readingsError` reports
   partial failures; `info.readingsUpdated` is the last fully successful run.
   EOS keys containing unsupported ioBroker ID characters are reported and
   skipped. Read-only display never configures EOS's data sources and cannot
   make EOS fetch measurements it does not already have.
   `settings` contains selected effective EOS settings (not live measurements),
   and `plan` contains that device's instructions from the last accepted plan,
   including future instructions. Check `plan.valid` and the plan timestamps;
   retained values may be stale when communication or planning fails.
   Open Device control and refresh the EOS device list. The adapter groups detected
   inverters, batteries, electric vehicles, appliances and heat sources by type.
   Heat pumps appear separately when EOS identifies them as such; an electric
   vehicle is not automatically identified as a physical wallbox. Existing
   mappings without a matching EOS device remain under Other mappings for review
   or removal; new mappings are added from detected devices.
   For optional control, add each controllable EOS resource ID and select the target states in the
   Admin object picker. The mode mapping is a
   JSON object such as `{"IDLE":0,"RUN":1}`; these numbers are **examples**,
   not device-independent commands. Use the actual target device's values.
   Configure a writable numeric factor state for each device. The
   adapter passes the EOS factor unchanged, so the target must accept 0–1
   with the semantics of the particular EOS mode. Mapping edits are drafts
   until **Apply device mappings** validates them; then save the adapter
   settings in ioBroker.
5. Observe `plan.raw` and `devices.*` with device writes disabled. Check that
   EOS receives every required current measurement, verify each mapping and its
   effect on the hardware, then explicitly confirm EOS's measurement sources
   and enable writing. Existing installations must also provide this new
   confirmation before control resumes.

If EOS sends a peak-shaving threshold, a writable numeric threshold state
accepting W is required. When a threshold state is configured, an instruction
without a threshold blocks control: the adapter cannot assume how to clear a
previous threshold, including after a restart. Device-specific unit conversion,
control arbitration, thermal-plan execution and hardware fallback are not
implemented.

## Operation and safety

`info.connection` reports health endpoint reachability; `plan.valid` reports
whether the latest cycle produced a usable plan and, with control enabled,
whether command processing succeeded. `info.lastError` contains failures.
An HTTP 404 from the plan endpoint can mean no plan exists or that the
connected EOS version lacks that endpoint. In prediction-only mode EOS does
not produce a new optimization plan.
`plan.warnings` contains warnings from the native OHMRAKEL42 solution only
when its plan ID matches the fetched plan. `plan.warningsError` and
`plan.warningsUpdated` report availability; on failure the previous warnings
are retained and may belong to an older plan. These diagnostics do not replace
EOS validation or change control decisions.
`devices.<resource>.confirmed` only means the mapped ioBroker states report
the requested values with `ack=true`; it is **not proof** of hardware action.
The adapter waits for factor and threshold states to acknowledge the requested
values before sending a mode change. `devices.<resource>.pending` indicates an
unconfirmed command. The adapter does not automatically retry an unchanged
unconfirmed command. Diagnose the target adapter before restarting.

A plan must have a timezone-aware generation time, be no older than the
configured maximum, and be within its declared validity period. The most
recent active FRBC, DDBC or OMBC instruction per resource is used. Unknown
instructions, missing mode mappings, unmapped peak-shaving thresholds,
or communication failures stop further writes. The adapter no longer validates
the freshness or completeness of the measurement inputs used by EOS before
executing a plan. `maxMeasurementAge` only affects the displayed `fresh` flag.
The operator must ensure EOS has reliable current inputs and suitable safeguards.
Commands already sent cannot be rolled back. No automatic hardware fallback
is defined: ensure the device or a separate controller handles loss of
communication and expired plans safely. Do not let another controller write
to the same hardware while this adapter controls it.

## EOS configuration

The EOS configuration tab reads the current values and OpenAPI schema from the
connected EOS server. Output-only fields and schema forms the editor cannot
interpret safely remain read-only. Select a field, enter its new value and
choose **Save in EOS**.
While editing, **Check value** checks the entered value against the selected
field's OpenAPI schema without changing EOS. The check is limited: formats,
EOS-specific validation and dependencies between settings are not checked.
A passing check does not guarantee EOS will accept the value when saved.
Arrays and objects use JSON; EOS remains responsible for validating values and
interdependent settings. Empty optional values are shown as not set, not
automatically treated as errors. Hints cover only selected documented cases.
The adapter checks the current field value before writing, but EOS does not
provide an atomic compare-and-swap, so concurrent external edits must be avoided.
The returned configuration is checked before saving; normalization or a
fallback to a different effective value is reported rather than silently saved.
Secret values are masked by EOS, so their exact contents cannot be verified.

Each save first blocks adapter device control, then changes the setting and asks
EOS to write its **entire current runtime configuration** to its configuration
file. Other runtime changes made directly in EOS are therefore saved too.
Failures can occur after the runtime change but before persistence; the UI
reports these separately. A failed or timed-out update may have reached EOS.
The adapter does not store EOS credentials in its own configuration. Known
credential names and schema password fields are masked in the display; avoid
putting credentials in unrelated settings.

Many EOS settings take effect at runtime, but some may need an EOS restart.
An EOS restart is not performed automatically. After a configuration change,
review a newly generated EOS plan and use **Resume device control**. The block
survives an adapter restart. If no baseline plan could be recorded, the first
resume attempt records one and control stays blocked until a subsequent plan
is available. A different plan ID or generation time does not prove which EOS
configuration was used during planning: the operator must verify that the
reviewed plan uses the new configuration. Previously sent commands are not undone.

EOS must be available on a trusted network; the adapter does not provide API
authentication. Only use HTTPS when supplied by EOS or a trusted reverse proxy.
The installed EOS instance's `/docs` and `/openapi.json` describe its actual
API version.

## Development

After changing the JavaScript admin components, run `npm run build:admin` to
update the bundled files in `admin/custom`.
