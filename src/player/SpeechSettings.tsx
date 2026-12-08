import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BaseModal } from "@/ui/BaseModal";
import { configureEngine, useEngines, type Engine } from "@/speech/speech";
import { useT } from "@/i18n";
import { Section, SECTION_ROW } from "@/ui/ui";
import { isTauri } from "@/workspace/util";

type Props = {
  isOpen: boolean;
  handleClose: () => void;
};

/** The settings of an engine: a key left empty is kept, cleared by its button. */
function EngineSettings({ engine }: { engine: Engine }) {
  const t = useT();
  const [values, setValues] = useState<Record<string, string>>(engine.config);
  const [message, setMessage] = useState("");
  useEffect(() => setValues(engine.config), [engine.config]);

  const save = async (changes: Record<string, string>) => {
    setMessage("");
    try {
      await configureEngine(engine.id, changes);
      setMessage(t("Saved"));
    } catch (e) {
      setMessage(String(e));
    }
  };
  // the secret ones only when typed, not to forget them
  const changes = () =>
    Object.fromEntries(
      engine.fields
        .filter((f) => !f.secret || values[f.name])
        .map((f) => [f.name, values[f.name] ?? ""]),
    );

  return (
    <Section
      title={
        <span className="flex items-center gap-2">
          {engine.name}
          <Status engine={engine} />
        </span>
      }
    >
      <div
        className={`${SECTION_ROW} flex flex-col gap-2`}
        data-testid={`engine-${engine.id}`}
      >
        {engine.online ? (
          <p className="text-xs text-base-content/60">
            {t("The text read is sent to the service.")}
          </p>
        ) : null}
        {engine.fields.map((f) => (
          <label
            key={f.name}
            className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2"
          >
            <span className="text-xs text-base-content/70 sm:text-sm sm:text-base-content sm:w-24 sm:shrink-0">
              {f.label}
            </span>
            <span className="flex items-center flex-1 min-w-0 gap-1">
              <input
                className="flex-1 min-w-0 input input-sm"
                type={f.secret ? "password" : "text"}
                value={values[f.name] ?? ""}
                placeholder={
                  f.secret && engine.config[f.name] !== undefined
                    ? t("saved, type to change")
                    : f.placeholder
                }
                onChange={(e) =>
                  setValues({ ...values, [f.name]: e.target.value })
                }
              />
              {f.secret && engine.config[f.name] !== undefined ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => void save({ [f.name]: "" })}
                >
                  {t("Clear")}
                </button>
              ) : null}
            </span>
          </label>
        ))}
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => void save(changes())}
          >
            {t("Save")}
          </button>
          {message ? (
            <span className="text-xs break-all text-base-content/70">
              {message}
            </span>
          ) : null}
        </div>
      </div>
    </Section>
  );
}

/** Whether an engine can be used. */
function Status({ engine }: { engine: Engine }) {
  const t = useT();
  return (
    <span
      className={`badge badge-sm normal-case tracking-normal font-normal ${engine.available ? "badge-success" : "badge-ghost"}`}
    >
      {engine.available
        ? t("ready")
        : engine.fields.length > 0
          ? t("not set up")
          : t("not available here")}
    </span>
  );
}

/** The engines to read aloud and their settings. */
export default function SpeechSettings({ isOpen, handleClose }: Props) {
  const t = useT();
  const engines = useEngines((state) => state.engines);
  const [cleared, setCleared] = useState(false);
  // opened again: the audio may have been made since
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) setCleared(false);
  }
  return (
    <BaseModal
      title={t("Speech engines")}
      scrollBody
      isOpen={isOpen}
      handleClose={handleClose}
    >
      <div className="flex flex-col gap-4 p-1 py-2 text-sm text-left">
        <Section>
          {engines
            .filter((e) => e.fields.length === 0)
            .map((e) => (
              <div
                key={e.id}
                className={`${SECTION_ROW} flex flex-col justify-center gap-0.5`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0">{e.name}</span>
                  <Status engine={e} />
                </div>
                {e.online ? (
                  <span className="text-xs text-base-content/60">
                    {t("The text read is sent to the service.")}
                  </span>
                ) : null}
              </div>
            ))}
        </Section>
        {engines
          .filter((e) => e.fields.length > 0)
          .map((e) => (
            <EngineSettings key={e.id} engine={e} />
          ))}
        {/* the audio made by the app; the browser keeps it only in memory */}
        {isTauri && engines.some((e) => e.kind === "audio") ? (
          <button
            type="button"
            className="self-start btn btn-ghost btn-sm"
            onClick={() =>
              void invoke("tts_clear_cache")
                .then(() => setCleared(true))
                .catch((e) => console.error("Failed to clear the audio:", e))
            }
          >
            {cleared ? t("Audio made cleared") : t("Clear the audio made")}
          </button>
        ) : null}
      </div>
    </BaseModal>
  );
}
