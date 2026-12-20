import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { invoke } from "@tauri-apps/api/core";
import { store } from "@/state/store";
import { mockInvoke } from "@/testUtils";
import {
  DEFAULT_CONFIG,
  relayLimitOf,
  relayUrlsIn,
  type ConfigInfo,
  type ShareConfig,
} from "./config";
import { asksRelay } from "./receive";
import SharingSettingsModal, { SharingSettings } from "./SharingSettings";

const infoOf = (config: Partial<ShareConfig> = {}): ConfigInfo => ({
  config: { ...DEFAULT_CONFIG, ...config },
  nodeId: "f".repeat(64),
  waiting: false,
});

describe("share config", () => {
  it("reads relay URLs as typed", () => {
    expect(
      relayUrlsIn(" https://a.org\n\nhttps://b.org, https://c.org "),
    ).toEqual(["https://a.org", "https://b.org", "https://c.org"]);
    expect(relayUrlsIn("  ")).toEqual([]);
  });

  it("asks before a relay over the limit set", () => {
    const limit = relayLimitOf({ ...DEFAULT_CONFIG, relayLimitMb: 1 });
    expect(limit).toBe(1 << 20);
    expect(asksRelay("relay", 2 << 20, limit)).toBe(true);
    expect(asksRelay("relay", 1 << 20, limit)).toBe(false);
    // 0: always asked
    expect(asksRelay("relay", 1, 0)).toBe(true);
  });
});

describe("SharingSettings", () => {
  it("saves the relays of one's own", async () => {
    const saved: unknown[] = [];
    mockInvoke(invoke, {
      p2p_config: infoOf(),
      p2p_set_config: (args: Record<string, unknown>) => {
        saved.push(args.config);
        return infoOf(args.config as ShareConfig);
      },
    });
    render(<SharingSettings />);
    expect(await screen.findByText("f".repeat(64))).toBeInTheDocument();
    await userEvent.selectOptions(
      screen.getByRole("combobox", { name: "Relay" }),
      "custom",
    );
    await userEvent.type(
      screen.getByLabelText("Relay URLs, one a line"),
      "https://relay.example.com",
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(saved).toEqual([
      expect.objectContaining({
        relay: "custom",
        relayUrls: ["https://relay.example.com"],
      }),
    ]);
  });

  it("adds a device of one's own by its node id", async () => {
    const saved: ShareConfig[] = [];
    mockInvoke(invoke, {
      p2p_config: infoOf(),
      p2p_set_config: (args: Record<string, unknown>) => {
        saved.push(args.config as ShareConfig);
        return infoOf(args.config as ShareConfig);
      },
    });
    render(<SharingSettings />);
    await screen.findByText("This device");
    const add = screen.getByRole("button", { name: "Add" });
    const id = screen.getByLabelText("Node id of the device");
    // this device's own id: not added
    await userEvent.type(id, "f".repeat(64));
    expect(add).toBeDisabled();
    await userEvent.clear(id);
    await userEvent.type(id, "A".repeat(64));
    await userEvent.type(screen.getByLabelText("Name of the device"), "Phone");
    expect(screen.queryByText("Changes not saved yet")).toBeNull();
    await userEvent.click(add);
    // added to the draft only: told so, not lost silently
    expect(screen.getByText("Changes not saved yet")).toBeInTheDocument();
    await userEvent.click(
      screen.getByLabelText("Receive books sent by other devices"),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Saved");
    expect(screen.queryByText("Changes not saved yet")).toBeNull();
    expect(saved[0].devices).toEqual([{ id: "a".repeat(64), name: "Phone" }]);
    expect(saved[0].listen).toBe(true);
  });

  it("is marked alpha beside its name", async () => {
    mockInvoke(invoke, { p2p_config: infoOf() });
    render(<SharingSettingsModal />);
    await act(async () => store.getState().setIsSharingSettingsOpen(true));
    expect(await screen.findByTestId("sharing-alpha")).toHaveTextContent("α");
    expect(await screen.findByText("This device")).toBeInTheDocument();
  });

  it("hides the relays and lookup in the local network only", async () => {
    mockInvoke(invoke, { p2p_config: infoOf({ lanOnly: true }) });
    render(<SharingSettings />);
    expect(await screen.findByText("This device")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Relay" })).toBeNull();
    expect(screen.queryByText("Address lookup")).toBeNull();
  });

  it("tells why settings are refused", async () => {
    mockInvoke(invoke, {
      p2p_config: infoOf(),
      p2p_set_config: () => {
        throw "No relay URL given";
      },
    });
    render(<SharingSettings />);
    await screen.findByText("This device");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No relay URL given",
    );
  });

  it("makes a new node id once confirmed", async () => {
    const calls: string[] = [];
    mockInvoke(invoke, {
      p2p_config: infoOf(),
      p2p_reset_identity: () => {
        calls.push("reset");
        return { ...infoOf(), nodeId: "a".repeat(64) };
      },
    });
    render(<SharingSettings />);
    await screen.findByText("This device");
    await userEvent.click(screen.getByRole("button", { name: "New node id" }));
    expect(calls).toEqual([]);
    const confirm = await screen.findAllByRole("button", {
      name: "New node id",
    });
    await userEvent.click(confirm[confirm.length - 1]);
    expect(await screen.findByText("a".repeat(64))).toBeInTheDocument();
    expect(calls).toEqual(["reset"]);
  });
});
