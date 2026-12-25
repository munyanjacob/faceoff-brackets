import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  batchLimitMessage,
  contendersFromFiles,
  parseNames,
  type NewContender,
  type RejectedFile,
} from "./contenderInput";
import { ImagePicker } from "./ImagePicker";

/** Type and press Enter, paste a list, or pick several images. */
export function AddContenders({
  onAdd,
  onHasTextChange,
}: {
  onAdd: (contenders: NewContender[]) => void;
  /** Whether a name is typed but not yet entered. */
  onHasTextChange: (hasText: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [rejected, setRejected] = useState<RejectedFile[]>([]);

  function changeName(next: string) {
    setName(next);
    onHasTextChange(next.trim() !== "");
  }

  function clearMessages() {
    setLimitMessage(null);
    setRejected([]);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const title = name.trim();
    changeName("");
    if (!title) return;
    clearMessages();
    onAdd([{ title }]);
  }

  function paste(event: React.ClipboardEvent) {
    const names = parseNames(event.clipboardData.getData("text/plain"));
    if (names.length < 2) return; // An ordinary paste into the field.
    // Anything already typed stays in the field.
    event.preventDefault();
    clearMessages();
    const overLimit = batchLimitMessage(names.length, "names");
    if (overLimit) setLimitMessage(overLimit);
    else onAdd(names.map((title) => ({ title })));
  }

  function pickImages(files: File[]) {
    clearMessages();
    const overLimit = batchLimitMessage(files.length, "images");
    if (overLimit) {
      setLimitMessage(overLimit);
      return;
    }
    const picked = contendersFromFiles(files);
    setRejected(picked.rejected);
    if (picked.contenders.length > 0) onAdd(picked.contenders);
  }

  return (
    <div className="mt-5 space-y-3 rounded-lg border border-dashed border-border p-4">
      <form onSubmit={submit} className="space-y-2">
        <Label htmlFor="contender-name">Contender name</Label>
        <Input
          id="contender-name"
          autoFocus
          autoComplete="off"
          enterKeyHint="enter"
          aria-describedby="contender-name-hint"
          value={name}
          onChange={(event) => changeName(event.target.value)}
          onPaste={paste}
        />
        <p id="contender-name-hint" className="text-sm text-muted-foreground">
          Press Enter to add a contender, or paste a list with one name per line.
        </p>
      </form>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ImagePicker multiple variant="outline" size="sm" onPick={pickImages}>
          Add images
        </ImagePicker>
        <p className="text-sm text-muted-foreground">
          Pick several at once. Each becomes a contender named after its file.
        </p>
      </div>

      {(limitMessage || rejected.length > 0) && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          {limitMessage && <p>{limitMessage}</p>}
          {rejected.length > 0 && (
            <>
              <p>These files were not added:</p>
              <ul className="list-disc space-y-1 pl-5">
                {rejected.map((file, index) => (
                  <li key={index} className="break-words">
                    {file.name}: {file.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={clearMessages}>
            Dismiss message
          </Button>
        </div>
      )}
    </div>
  );
}
