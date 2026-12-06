import type { NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { DrawerScreenProps } from '@react-navigation/drawer';
import type { CompositeScreenProps } from '@react-navigation/native';

export type ChatParams = {
  chatId?: string;
  projectId?: string;
  /** Новое значение заставляет перечитать историю (после голосового режима). */
  reloadKey?: number;
};

export type DrawerParamList = {
  Chat: ChatParams | undefined;
};

export type RootStackParamList = {
  Welcome: undefined;
  SignIn: undefined;
  SignUp: undefined;
  Server: undefined;
  Unreachable: undefined;
  Main: NavigatorScreenParams<DrawerParamList> | undefined;
  Voice: { chatId?: string; projectId?: string };
  Projects: undefined;
  Project: { projectId: string };
  ProjectEditor: { projectId?: string } | undefined;
  Library: { projectId?: string } | undefined;
  Tasks: undefined;
  Task: { taskId: string };
  TaskEditor: { taskId?: string } | undefined;
  Memory: undefined;
  Settings: undefined;
};

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

export type ChatScreenProps = CompositeScreenProps<
  DrawerScreenProps<DrawerParamList, 'Chat'>,
  NativeStackScreenProps<RootStackParamList>
>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}
