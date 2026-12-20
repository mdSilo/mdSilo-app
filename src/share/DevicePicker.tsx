import { useEffect, useState } from "react";
import { Spinner } from "@/ui/ui";
import { useT } from "@/i18n";
import { nearbyDevices, shortId, type NearbyDevice } from "./api";
import { setMine, useShareConfig, type Device } from "./config";

/** how often the devices nearby are asked again */
const POLL_MS = 3000;

/** the name of a device, or its short id */
export const deviceName = (d: { id: string; name?: string | null }) =>
  d.name?.trim() || shortId(d.id);

/**
 * The devices to send books to: one's own (found by their node id, nearby
 * or over the internet), and the devices of mdSilo in the local network.
 */
export default function DevicePicker({
  onPick,
  disabled,
}: {
  onPick: (device: Device) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const config = useShareConfig();
  const [nearby, setNearby] = useState<NearbyDevice[] | undefined>();
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const found = await nearbyDevices();
        if (live) {
          setNearby(found);
          setError("");
        }
      } catch (e) {
        if (live) setError(String(e));
      }
      if (live) timer = setTimeout(() => void poll(), POLL_MS);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);

  const near = (id: string) => nearby?.find((n) => n.id === id);
  const others = (nearby ?? []).filter(
    (n) => !config.devices.some((d) => d.id === n.id),
  );

  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className="text-error">
          {error}
        </p>
      ) : null}
      {config.devices.length ? (
        <section className="flex flex-col gap-1">
          <h3 className="font-semibold">{t("My devices")}</h3>
          <ul className="flex flex-col gap-1">
            {config.devices.map((d) => {
              const found = near(d.id);
              return (
                <li
                  key={d.id}
                  className="flex items-center gap-2 p-2 rounded-md bg-base-200"
                >
                  <span className="flex-1 min-w-0 truncate">
                    {deviceName(d)}
                    <span className="ms-2 text-xs text-base-content/60">
                      {found
                        ? found.accepting
                          ? t("Nearby")
                          : t("Nearby, not receiving")
                        : shortId(d.id)}
                    </span>
                  </span>
                  <button
                    className="btn btn-xs btn-primary"
                    disabled={disabled}
                    onClick={() => onPick(d)}
                  >
                    {t("Send")}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section className="flex flex-col gap-1">
        <h3 className="flex items-center gap-2 font-semibold">
          {t("Nearby devices")}
          {nearby === undefined ? <Spinner /> : null}
        </h3>
        {others.length ? (
          <ul className="flex flex-col gap-1">
            {others.map((n) => (
              <li
                key={n.id}
                className="flex items-center gap-2 p-2 rounded-md bg-base-200"
              >
                <span className="flex-1 min-w-0 truncate">
                  {deviceName(n)}
                  <span className="ms-2 text-xs text-base-content/60">
                    {n.accepting ? shortId(n.id) : t("Not receiving")}
                  </span>
                </span>
                <button
                  className="btn btn-xs btn-ghost"
                  title={t(
                    "Its books sent are then taken without asking, and it is listed here even when not nearby",
                  )}
                  onClick={() =>
                    void setMine({ id: n.id, name: n.name ?? "" }, true).catch(
                      (e: unknown) => setError(String(e)),
                    )
                  }
                >
                  {t("Add to my devices")}
                </button>
                <button
                  className="btn btn-xs btn-primary"
                  disabled={disabled || !n.accepting}
                  onClick={() => onPick({ id: n.id, name: n.name ?? "" })}
                >
                  {t("Send")}
                </button>
              </li>
            ))}
          </ul>
        ) : nearby !== undefined ? (
          <p className="text-xs text-base-content/60">
            {t(
              "No device found in this network. On the other device, open mdSilo and turn on Receive books sent by other devices, in Settings > Sharing.",
            )}
          </p>
        ) : null}
      </section>
    </div>
  );
}
