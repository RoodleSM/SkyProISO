"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const call = (name) => (arg) => ipcRenderer.invoke("gfn:" + name, arg);
const listeners = new Map(); // evento → Set<cb>
ipcRenderer.on("gfn:event", (_e, { event, data }) => { for (const cb of listeners.get(event) ?? []) cb(data); });

contextBridge.exposeInMainWorld("gfnDesktop", {
  http: call("http"), wsOpen: call("wsOpen"), wsSend: call("wsSend"), wsClose: call("wsClose"),
  secureGet: call("secureGet"), secureSet: call("secureSet"), secureRemove: call("secureRemove"),
  openExternal: call("openExternal"), openLoginPage: call("openLoginPage"),
  linkListen: call("linkListen"), linkStop: call("linkStop"),
  wifiStatus: call("wifiStatus"), wifiScan: call("wifiScan"), wifiConnect: call("wifiConnect"), wifiRadio: call("wifiRadio"), wifiDisconnect: call("wifiDisconnect"),
  audioStatus: call("audioStatus"), audioVolume: call("audioVolume"), audioMute: call("audioMute"), audioOutput: call("audioOutput"), spotifyInstall: call("spotifyInstall"),
  appsState: call("appsState"), appsHome: call("appsHome"), mediaStatus: call("mediaStatus"), mediaControl: call("mediaControl"),
  btStatus: call("btStatus"), btPower: call("btPower"), btScan: call("btScan"), btConnect: call("btConnect"), btDisconnect: call("btDisconnect"), btRemove: call("btRemove"), btPair: call("btPair"),
  appsAvailable: call("appsAvailable"), homeInfo: call("homeInfo"), steamPrices: call("steamPrices"), launchApp: call("launchApp"),
  setImmersive: call("setImmersive"), toggleFullscreen: call("toggleFullscreen"), exit: call("exit"),
  on(event, cb) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event).add(cb);
    return () => listeners.get(event)?.delete(cb);
  },
});
