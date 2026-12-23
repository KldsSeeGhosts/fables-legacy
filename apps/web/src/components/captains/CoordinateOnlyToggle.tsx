import { T, useGT } from "gt-react";

import { Switch } from "../ui/switch";

export function CoordinateOnlyToggle({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="grid gap-1">
        <span className="text-label">
          <T>Coordinate only</T>
        </span>
        <p className="text-meta text-muted-foreground">
          <T>
            Ask this Duet to hand all project work to Solos. This does not change its tool
            permissions.
          </T>
        </p>
      </div>
      <Switch
        aria-label={gt`Coordinate only`}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}
