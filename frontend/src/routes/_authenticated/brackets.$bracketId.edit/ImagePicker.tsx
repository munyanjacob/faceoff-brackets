import { useRef } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { ALLOWED_IMAGE_MIME_TYPES } from "./contenderInput";

/** A button that opens the file picker and hands over the choice at once. */
export function ImagePicker({
  onPick,
  multiple = false,
  ...buttonProps
}: {
  onPick: (files: File[]) => void;
  multiple?: boolean;
} & Omit<ButtonProps, "type" | "onClick">) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <Button {...buttonProps} type="button" onClick={() => inputRef.current?.click()} />
      <input
        ref={inputRef}
        type="file"
        hidden
        multiple={multiple}
        accept={ALLOWED_IMAGE_MIME_TYPES.join(",")}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          // Otherwise choosing the same file again would not fire a change.
          event.target.value = "";
          if (files.length > 0) onPick(files);
        }}
      />
    </>
  );
}
