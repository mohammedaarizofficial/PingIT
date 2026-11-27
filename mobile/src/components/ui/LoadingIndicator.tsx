import { ActivityIndicator, type ActivityIndicatorProps } from 'react-native';

import { colors } from '../../theme';

export type LoadingIndicatorProps = Omit<ActivityIndicatorProps, 'color'> & {
  /** Defaults to the accent colour. */
  color?: string;
};

export function LoadingIndicator({
  color = colors.accent,
  testID = 'loading-indicator',
  ...rest
}: LoadingIndicatorProps) {
  return <ActivityIndicator {...rest} color={color} testID={testID} />;
}
