import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";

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
  const title = gt`Coordinate only`;
  return (
    <View className="min-h-11 flex-row items-center justify-between gap-3">
      <View className="min-w-0 flex-1 gap-1">
        <Text className="font-t3-medium text-sm">{title}</Text>
        <Text className="text-sm text-foreground-muted">
          {gt`Ask this Duet to hand all project work to Solos. This does not change its tool permissions.`}
        </Text>
      </View>
      <ThemedSwitch
        accessibilityLabel={title}
        value={checked}
        disabled={disabled}
        onValueChange={onChange}
      />
    </View>
  );
}
