import React, { createContext, useContext, useEffect, useState } from "react";
import { AppState, Button, Text, View } from "react-native";
import * as LocalAuth from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";

const key = "fieldtrack_device_lock";
const LockContext = createContext({enabled: false, toggle: async () => {}});
export const useDeviceLock = () => useContext(LockContext);

export function DeviceLock({children}: {children: React.ReactNode}) {
  const [enabled, setEnabled] = useState(false);
  const [locked, setLocked] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = async () => {
      const active = await SecureStore.getItemAsync(key) === "1";
      setEnabled(active);
      setLocked(active);
      setStarted(!active);
      setLoaded(true);
    };
    void load().catch(() => {setEnabled(true); setLoaded(true);});
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener("change", state => {if (state === "background") setLocked(true);});
    return () => subscription.remove();
  }, [enabled]);
  async function authenticate() {
    const result = await LocalAuth.authenticateAsync({promptMessage:"Unlock FieldTrack", disableDeviceFallback:false});
    if (!result.success) throw new Error("Device authentication was not completed.");
  }
  async function toggle() {
    if (!enabled && !(await LocalAuth.isEnrolledAsync())) throw new Error("Set up biometrics in your device settings first.");
    await authenticate();
    await SecureStore.setItemAsync(key, enabled ? "0" : "1");
    setEnabled(!enabled);
    setLocked(false);
  }
  return <LockContext.Provider value={{enabled, toggle}}>
    {started && <View style={{flex:1, display:locked ? "none" : "flex"}}>{children}</View>}
    {loaded && locked && <View style={{flex:1, justifyContent:"center", padding:24}}>
      <Text>FieldTrack is locked</Text>
      <Button title="Unlock workspace" disabled={busy} onPress={async () => {
        setBusy(true);
        try { await authenticate(); setStarted(true); setLocked(false); setError(""); }
        catch (cause) {setError(cause instanceof Error ? cause.message : "Unlock failed.");}
        finally {setBusy(false);}
      }}/>
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </View>}
  </LockContext.Provider>;
}
