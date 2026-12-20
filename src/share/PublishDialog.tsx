import { useEffect, useState } from "react";
import { BaseModal } from "@/ui/BaseModal";
import { Spinner } from "@/ui/ui";
import { tn, useT } from "@/i18n";
import type { ShareItem } from "./api";
import { listCircles, publishInCircle, type CircleInfo } from "./circles";

/**
 * Books of the library offered in a circle: listed in its catalog for its
 * members to find, and served from this device while mdSilo is open.
 */
export default function PublishDialog({
  books,
  onClose,
}: {
  books: ShareItem[];
  onClose: () => void;
}) {
  const t = useT();
  const [circles, setCircles] = useState<CircleInfo[] | undefined>();
  const [circle, setCircle] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<number | undefined>();

  useEffect(() => {
    listCircles()
      .then((list) => {
        const open = list.filter((c) => !c.readOnly);
        setCircles(open);
        setCircle(open[0]?.id ?? "");
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const publish = async () => {
    setWorking(true);
    setError("");
    try {
      setDone(await publishInCircle(circle, books));
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  };

  const name = circles?.find((c) => c.id === circle)?.name ?? "";
  return (
    <BaseModal
      title={tn(
        "Offer {count} book in a circle",
        "Offer {count} books in a circle",
        books.length,
      )}
      isOpen
      handleClose={onClose}
    >
      <div className="flex flex-col gap-3 text-left text-sm">
        {error ? (
          <p role="alert" className="text-error">
            {error}
          </p>
        ) : null}
        {done !== undefined ? (
          <p role="status">
            {tn(
              "{count} book offered in {name}.",
              "{count} books offered in {name}.",
              done,
              { name },
            )}
          </p>
        ) : circles === undefined ? (
          <Spinner />
        ) : circles.length === 0 ? (
          <p className="text-base-content/70">
            {t(
              "You are in no circle where you can offer books. Make one, or join one with a member invite, in Circles in the library.",
            )}
          </p>
        ) : (
          <>
            <label className="flex flex-col gap-1">
              <span>{t("Circle")}</span>
              <select
                className="select select-sm"
                value={circle}
                onChange={(e) => setCircle(e.target.value)}
              >
                {circles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs text-base-content/60">
              {t(
                "Its members see the titles, and can get the books from this device while mdSilo is open. Annotations are not offered. Share only books you have the right to share.",
              )}
            </p>
          </>
        )}
        <div className="flex items-center justify-end gap-2">
          {working ? <Spinner /> : null}
          <button className="btn btn-sm btn-ghost" onClick={onClose}>
            {done !== undefined ? t("Close") : t("Cancel")}
          </button>
          {done === undefined && circles?.length ? (
            <button
              className="btn btn-sm btn-primary"
              disabled={working || !circle}
              onClick={() => void publish()}
            >
              {t("Offer")}
            </button>
          ) : null}
        </div>
      </div>
    </BaseModal>
  );
}
