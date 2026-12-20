import { useEffect, useState } from "react";
import { useStore } from "@/state/store";
import { AlphaBadge } from "@/ui/AlphaBadge";
import { BaseModal } from "@/ui/BaseModal";
import { ConfirmModal } from "@/ui/Dialogs";
import { Spinner } from "@/ui/ui";
import { tk, useT } from "@/i18n";
import { EXPIRIES } from "./api";
import {
  DEFAULT_CONFIG,
  loadShareConfig,
  relayUrlsIn,
  resetIdentity,
  saveShareConfig,
  type ConfigInfo,
  type Device,
  type Relay,
  type ShareConfig,
} from "./config";
import { deviceName } from "./DevicePicker";
import { expiryLabel } from "./ShareDialog";

const RELAY_LABELS: Record<Relay, string> = {
  default: tk("Public relays of n0 (default)"),
  custom: tk("My own relays"),
  none: tk("No relay"),
};

/** a relay of one's own, see docs/p2p-sharing.md §8 */
const RELAY_COMMAND = `cargo install iroh-relay --features server
iroh-relay --config-path relay.toml`;

const RELAY_TOML = `enable_relay = true
enable_quic_addr_discovery = true

[tls]
cert_mode = "LetsEncrypt"
hostname = "relay.example.com"
contact = "you@example.com"

# at most 1 MB/s for each client
[limits.client.rx]
bytes_per_second = 1048576
max_burst_bytes = 4194304`;

/**
 * Settings > Sharing: whether books are shared, how this device finds
 * others and is found (relays, address lookup, the local network only),
 * the limits, its node id. Of this device: not synced with the workspace.
 */
export function SharingSettings() {
  const t = useT();
  const [info, setInfo] = useState<ConfigInfo | undefined>();
  const [draft, setDraft] = useState<ShareConfig>(DEFAULT_CONFIG);
  const [urls, setUrls] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [resetting, setResetting] = useState(false);

  const take = (got: ConfigInfo) => {
    setInfo(got);
    setDraft(got.config);
    setUrls(got.config.relayUrls.join("\n"));
  };

  useEffect(() => {
    loadShareConfig()
      .then(take)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const change = (patch: Partial<ShareConfig>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...patch }));
  };

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      take(await saveShareConfig({ ...draft, relayUrls: relayUrlsIn(urls) }));
      setSaved(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    setError("");
    try {
      const got = await resetIdentity();
      setInfo(got);
    } catch (e) {
      setError(String(e));
    }
  };

  // changed here, not saved yet: told, not lost silently on closing
  const dirty =
    !!info &&
    JSON.stringify({ ...draft, relayUrls: relayUrlsIn(urls) }) !==
      JSON.stringify(info.config);

  if (!info) {
    return error ? (
      <p role="alert" className="text-sm text-error">
        {error}
      </p>
    ) : (
      <Spinner />
    );
  }

  const offline = draft.lanOnly;
  return (
    <div className="flex flex-col gap-4 text-left text-sm">
      <label className="flex items-center justify-between gap-2">
        <span>{t("Share books with other devices")}</span>
        <input
          type="checkbox"
          className="toggle toggle-sm toggle-primary"
          checked={draft.enabled}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
      </label>
      {draft.enabled ? (
        <>
          <label className="flex flex-col gap-1">
            <span>{t("Display name")}</span>
            <input
              type="text"
              className="input input-sm w-full"
              maxLength={64}
              placeholder={t("Shown to whom gets your shares")}
              value={draft.displayName}
              onChange={(e) => change({ displayName: e.target.value })}
            />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span>{t("Receive books sent by other devices")}</span>
            <input
              type="checkbox"
              className="toggle toggle-sm toggle-primary"
              checked={draft.listen}
              onChange={(e) => change({ listen: e.target.checked })}
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/60">
            {t(
              "While mdSilo is open, this device can be seen by the devices in the same network, and books can be sent to it. You are asked first, except for books from your own devices.",
            )}
          </p>

          <MyDevices
            devices={draft.devices}
            self={info.nodeId}
            onChange={(devices) => change({ devices })}
          />

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold">{t("Network")}</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                className="radio radio-sm"
                name="p2p-network"
                checked={!draft.lanOnly}
                onChange={() => change({ lanOnly: false })}
              />
              {t("Internet and local network")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                className="radio radio-sm"
                name="p2p-network"
                checked={draft.lanOnly}
                onChange={() => change({ lanOnly: true })}
              />
              {t("Local network only")}
            </label>
            {offline ? (
              <p className="text-xs text-base-content/60">
                {t(
                  "No relay, no address lookup on the internet, and share codes hold only local addresses: only devices in the same network can get your books.",
                )}
              </p>
            ) : null}
          </fieldset>

          {!offline ? (
            <>
              <label className="flex flex-col gap-1">
                <span className="font-semibold">{t("Relay")}</span>
                <select
                  className="select select-sm w-full"
                  value={draft.relay}
                  onChange={(e) => change({ relay: e.target.value as Relay })}
                >
                  {(Object.keys(RELAY_LABELS) as Relay[]).map((r) => (
                    <option key={r} value={r}>
                      {t(RELAY_LABELS[r])}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs text-base-content/60">
                {draft.relay === "none"
                  ? t(
                      "Without a relay, devices behind some routers cannot reach each other.",
                    )
                  : t(
                      "A relay forwards the encrypted data when two devices cannot connect directly. It cannot read the books.",
                    )}
              </p>
              {draft.relay === "custom" ? (
                <label className="flex flex-col gap-1">
                  <span>{t("Relay URLs, one a line")}</span>
                  <textarea
                    className="textarea textarea-sm w-full font-mono"
                    rows={3}
                    placeholder="https://relay.example.com"
                    value={urls}
                    onChange={(e) => {
                      setSaved(false);
                      setUrls(e.target.value);
                    }}
                  />
                </label>
              ) : null}

              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-semibold">
                  {t("Address lookup")}
                </legend>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={draft.n0Dns}
                    onChange={(e) => change({ n0Dns: e.target.checked })}
                  />
                  {t("DNS of n0 (default)")}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="checkbox checkbox-sm"
                    checked={draft.dht}
                    onChange={(e) => change({ dht: e.target.checked })}
                  />
                  {t("Mainline DHT (BitTorrent's network, no server)")}
                </label>
                <p className="text-xs text-base-content/60">
                  {t(
                    "How devices find each other when an address in a code no longer works. Devices in the local network are always found.",
                  )}
                </p>
              </fieldset>
            </>
          ) : null}

          <label className="flex items-center justify-between gap-2">
            <span>{t("Ask before receiving through a relay over (MB)")}</span>
            <input
              type="number"
              className="input input-sm w-24"
              min={0}
              step={1}
              value={draft.relayLimitMb}
              onChange={(e) =>
                // whole MB: the app takes no fraction
                change({
                  relayLimitMb: Math.max(
                    0,
                    Math.trunc(Number(e.target.value)) || 0,
                  ),
                })
              }
            />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>{t("Books shared for")}</span>
            <select
              className="select select-sm"
              value={draft.defaultExpiry}
              onChange={(e) =>
                change({ defaultExpiry: Number(e.target.value) })
              }
            >
              {(EXPIRIES.includes(draft.defaultExpiry)
                ? EXPIRIES
                : [...EXPIRIES, draft.defaultExpiry]
              ).map((secs) => (
                <option key={secs} value={secs}>
                  {expiryLabel(secs, t)}
                </option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <p className="text-xs text-base-content/60">
          {t(
            "Off: the shares are not served, and nothing can be received. The books stay shared until they expire, served again once on.",
          )}
        </p>
      )}

      {error ? (
        <p role="alert" className="text-error">
          {error}
        </p>
      ) : null}
      {info.waiting ? (
        <p className="text-xs text-base-content/70">
          {t(
            "The network settings apply once the books being received are in.",
          )}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {dirty ? (
          <span role="status" className="me-auto text-xs text-warning">
            {t("Changes not saved yet")}
          </span>
        ) : saved ? (
          <span className="me-auto text-xs text-base-content/60">
            {t("Saved")}
          </span>
        ) : null}
        <button
          className="btn btn-sm btn-primary"
          disabled={saving}
          onClick={() => void save()}
        >
          {saving ? <Spinner /> : null}
          {t("Save")}
        </button>
      </div>

      <div className="flex flex-col gap-1 pt-3 border-t border-base-300">
        <span className="font-semibold">{t("This device")}</span>
        <code
          className="text-xs break-all select-all"
          aria-label={t("Node id")}
        >
          {info.nodeId}
        </code>
        <p className="text-xs text-base-content/60">
          {t(
            "Its node id, in every code it gives. A new one stops every share.",
          )}
        </p>
        <div>
          <button
            className="btn btn-xs btn-ghost text-error"
            onClick={() => setResetting(true)}
          >
            {t("New node id")}
          </button>
        </div>
      </div>

      <details className="pt-3 border-t border-base-300">
        <summary className="font-semibold cursor-pointer">
          {t("Run a relay of your own")}
        </summary>
        <div className="flex flex-col gap-2 mt-2 text-xs">
          <p>
            {t(
              "On a server with a public IP and a domain name pointing to it, open the ports 80 and 443 (TCP) and 7842 (UDP), put this in relay.toml (your domain and email in it), then install and start the relay:",
            )}
          </p>
          <pre className="p-2 overflow-x-auto rounded bg-base-200">
            {RELAY_TOML}
          </pre>
          <pre className="p-2 overflow-x-auto rounded bg-base-200">
            {RELAY_COMMAND}
          </pre>
          <p>
            {t(
              "Then choose My own relays above, with https://relay.example.com (your domain). The limits keep its traffic in check; whoever shares with you needs a relay they can reach too, e.g. the same one.",
            )}
          </p>
        </div>
      </details>

      <ConfirmModal
        title={t("A new node id for this device?")}
        message={t(
          "Every share stops: their codes get nothing any more. Devices that knew this one will not recognize it.",
        )}
        confirmLabel={t("New node id")}
        danger
        isOpen={resetting}
        onConfirm={() => void reset()}
        handleClose={() => setResetting(false)}
      />
    </div>
  );
}

/**
 * One's own devices: books are sent to them without a code, and taken from
 * them without asking. Added by their node id, shown in their settings.
 */
function MyDevices({
  devices,
  self,
  onChange,
}: {
  devices: Device[];
  /** this device's node id: not one to add */
  self: string;
  onChange: (devices: Device[]) => void;
}) {
  const t = useT();
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const clean = id.trim().toLowerCase();
  const valid =
    /^[0-9a-f]{64}$/.test(clean) &&
    clean !== self &&
    !devices.some((d) => d.id === clean);
  const add = () => {
    if (!valid) return;
    onChange([...devices, { id: clean, name: name.trim() }]);
    setId("");
    setName("");
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-semibold">{t("My devices")}</legend>
      {devices.length ? (
        <ul className="flex flex-col gap-1">
          {devices.map((d) => (
            <li
              key={d.id}
              className="flex items-center gap-2 p-2 rounded-md bg-base-100"
            >
              <span className="flex-1 min-w-0">
                <span className="block truncate">{deviceName(d)}</span>
                <code className="block text-xs truncate text-base-content/60">
                  {d.id}
                </code>
              </span>
              <button
                className="btn btn-xs btn-ghost text-error"
                aria-label={t("Remove {name}", { name: deviceName(d) })}
                onClick={() => onChange(devices.filter((x) => x.id !== d.id))}
              >
                {t("Remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          className="input input-sm flex-[2] min-w-40 font-mono"
          placeholder={t("Node id of the device")}
          aria-label={t("Node id of the device")}
          value={id}
          spellCheck={false}
          onChange={(e) => setId(e.target.value)}
        />
        <input
          type="text"
          className="input input-sm flex-1 min-w-24"
          placeholder={t("Name")}
          aria-label={t("Name of the device")}
          maxLength={64}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn btn-sm" disabled={!valid} onClick={add}>
          {t("Add")}
        </button>
      </div>
      <p className="text-xs text-base-content/60">
        {t(
          "Books are sent to them without a code, and books from them are taken without asking. A node id is in This device, in the settings of each device; a device nearby can also be added when sending.",
        )}
      </p>
    </fieldset>
  );
}

/** Settings > Sharing in a dialog of its own (desktop only). */
export default function SharingSettingsModal() {
  const t = useT();
  const isOpen = useStore((state) => state.isSharingSettingsOpen);
  const setIsOpen = useStore((state) => state.setIsSharingSettingsOpen);
  return (
    <BaseModal
      title={
        <span className="flex items-center justify-center gap-1">
          {t("Sharing")}
          <AlphaBadge testId="sharing-alpha" />
        </span>
      }
      isOpen={isOpen}
      handleClose={() => setIsOpen(false)}
      panelClassName="max-w-lg"
    >
      <div className="p-3 bg-base-200">
        {isOpen ? <SharingSettings /> : null}
      </div>
    </BaseModal>
  );
}
