/* eslint-disable @typescript-eslint/no-explicit-any */
import { invoke } from "@tauri-apps/api/core";
import { hasFs } from "@/workspace/util";

interface StorageData {
  status: boolean;
  data: JSON;
}

/**
 * Set data to local storage
 * @param {string} key
 * @param {any} value
 * @returns {Promise<void>}
 */
export const set = async (key: string, value: any): Promise<void> => {
  if (hasFs) {
    return await invoke("set_data", { key, value });
  } else {
    localStorage.setItem(key, JSON.stringify(value));
  }
};

/**
 * Get data from local storage
 * @param {string} key
 * @returns {Promise<any>}
 */
export const get = async (key: string): Promise<JSON | any> => {
  if (hasFs) {
    const storeData: StorageData = await invoke("get_data", { key });
    return storeData.status ? storeData.data : {};
  } else {
    const storeData = localStorage.getItem(key);
    if (!storeData) return {};
    try {
      return JSON.parse(storeData);
    } catch {
      return {};
    }
  }
};

/**
 * Remove data in local storage
 * @param {string} key
 * @returns {any}
 */
export const remove = async (key: string): Promise<void> => {
  if (hasFs) {
    await invoke("delete_data", { key });
  } else {
    localStorage.removeItem(key);
  }
};

export default { set, get, remove };

// for Log
//
type LogItem = {
  ty: string;
  info: string;
  timestamp: string; // Date
};

/**
 * Write a log
 * @param {string} ty - log type: info, error, warning, ..
 * @param {string} info - log information
 * @returns {Promise<void>}
 */
export const setLog = async (ty: string, info: string): Promise<boolean> => {
  const logData: LogItem[] = [
    { ty, info, timestamp: new Date().toLocaleString() },
  ];
  return await invoke("set_log", { logData });
};

/**
 * Get the logs
 * @returns {Promise<LogItem[]>}
 */
export const getLog = async (): Promise<LogItem[]> => {
  return await invoke("get_log");
};

/**
 * clear the logs
 * @returns void
 */
export const clearLog = async (): Promise<void> => {
  return await invoke("del_log");
};
