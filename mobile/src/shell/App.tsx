/** The shell: safe areas, theme, and a native stack with a chat sliding over home. */
import { DarkTheme, DefaultTheme, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator, type NativeStackScreenProps } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { Fragment } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { AppModules, ChatRef } from "../modules";
import { useTheme } from "../theme/theme";

type Routes = { Home: undefined; Chat: ChatRef };
const Stack = createNativeStackNavigator<Routes>();

export function createApp({ Home, Chat, Provider = Fragment }: AppModules) {
  // Made once, outside render: a new component type on each render would remount the screen.
  const HomeRoute = ({ navigation }: NativeStackScreenProps<Routes, "Home">) => (
    // navigate, not push: a double tap must not open the chat twice.
    <Home openChat={({ nodeId, chatId }) => navigation.navigate("Chat", { nodeId, chatId })} />
  );
  const ChatRoute = ({ navigation, route }: NativeStackScreenProps<Routes, "Chat">) => (
    <Chat chat={route.params} back={() => { if (navigation.isFocused()) navigation.goBack(); }} />
  );

  return function App() {
    const t = useTheme();
    const base = t.dark ? DarkTheme : DefaultTheme;
    const colors = { ...base.colors, primary: t.acc, background: t.canvas, card: t.panel, text: t.txb, border: t.line };
    return (
      <SafeAreaProvider>
        <StatusBar style={t.dark ? "light" : "dark"} />
        <Provider>
          <NavigationContainer theme={{ ...base, colors }}>
            <Stack.Navigator screenOptions={{ headerShown: false, animation: "slide_from_right" }}>
              <Stack.Screen name="Home" component={HomeRoute} />
              <Stack.Screen name="Chat" component={ChatRoute} />
            </Stack.Navigator>
          </NavigationContainer>
        </Provider>
      </SafeAreaProvider>
    );
  };
}
