import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { canShare, DEFAULT_EXPIRY, RELAY_LIMIT } from "./api";

/**
 * The settings of sharing, kept by the app (src-tauri/src/p2p/config.rs),
 * not in the workspace: they are of this device. See docs/p2p-sharing.md §8.
 */
export type Relay = "default" | "custom" | "none";

/** a device of one's own: its books sent are taken without asking */
export type Device = { id: string; name: string };

export type ShareConfig = {
  enabled: boolean;
  displayName: string;
  relay: Relay;
  relayUrls: string[];
  n0Dns: boolean;
  dht: boolean;
  lanOnly: boolean;
  relayLimitMb: number;
  /** seconds; 0 until stopped */
  defaultExpiry: number;
  /** books sent by others taken (asked) while mdSilo is open */
  listen: boolean;
  devices: Device[];
};

export type ConfigInfo = {
  config: ShareConfig;
  nodeId: string;
  /** the network settings wait for the transfers going on to end */
  waiting: boolean;
};

export const DEFAULT_CONFIG: ShareConfig = {
  enabled: true,
  displayName: "",
  relay: "default",
  relayUrls: [],
  n0Dns: true,
  dht: false,
  lanOnly: false,
  relayLimitMb: RELAY_LIMIT >> 20,
  defaultExpiry: DEFAULT_EXPIRY,
  listen: false,
  devices: [],
};

let current: ShareConfig | undefined;
const listeners = new Set<(config: ShareConfig) => void>();

function publish(config: ShareConfig) {
  current = config;
  listeners.forEach((l) => l(config));
}

export async function loadShareConfig(): Promise<ConfigInfo> {
  const info = await invoke<ConfigInfo>("p2p_config");
  publish(info.config);
  return info;
}

/** Saved, and told to the views using it; the error if not fit. */
export async function saveShareConfig(
  config: ShareConfig,
): Promise<ConfigInfo> {
  const info = await invoke<ConfigInfo>("p2p_set_config", { config });
  publish(info.config);
  return info;
}

/** One's own devices with this one in or out; saved. */
export async function setMine(device: Device, mine: boolean) {
  const { config } = await loadShareConfig();
  const devices = config.devices.filter((d) => d.id !== device.id);
  if (mine) devices.push(device);
  return saveShareConfig({ ...config, devices });
}

/** A new node id: every share stopped. */
export const resetIdentity = () => invoke<ConfigInfo>("p2p_reset_identity");

/** The settings of sharing, the defaults until known (or off the desktop). */
export function useShareConfig(): ShareConfig {
  const [config, setConfig] = useState(current ?? DEFAULT_CONFIG);
  useEffect(() => {
    listeners.add(setConfig);
    if (!current && canShare) {
      loadShareConfig().catch(() => undefined);
    }
    return () => {
      listeners.delete(setConfig);
    };
  }, []);
  return config;
}

/** got through a relay without asking: at most so many bytes */
export const relayLimitOf = (config: ShareConfig) =>
  Math.max(0, config.relayLimitMb) * (1 << 20);

/** One URL a line, or several on one, as typed: tidied. */
export const relayUrlsIn = (text: string) =>
  text
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter(Boolean);
