import { invoke } from "@tauri-apps/api/core";
import type { FileMetaData } from "./directory";
import { hasFs, normalizeSlash, joinPath, getDirPath } from "./util";

/** Invoke Rust command to handle files */
class FileAPI {
  readonly fileName: string;
  readonly parentDir: string | undefined;

  constructor(fileName: string, parentDir?: string) {
    if (parentDir && typeof fileName === "string") {
      this.parentDir = parentDir;
      this.fileName = normalizeSlash(joinPath(parentDir, fileName));
    } else {
      this.fileName = normalizeSlash(fileName);
    }
  }

  /**
   * Read text file
   * @returns {Promise<any>}
   */
  readFile(): Promise<string> {
    if (typeof this.fileName !== "string") {
      return Promise.reject("File name is not a string");
    }
    if (!hasFs) {
      return Promise.reject(
        "Read file is not supported without a file system backend",
      );
    }
    return invoke<string>("read_file", { filePath: this.fileName });
  }

  /**
   * Read file and return as JSON
   * @returns {Promise<JSON>}
   */
  async readJSONFile(): Promise<JSON> {
    const content = await this.readFile();
    return JSON.parse(content);
  }

  /**
   * Return true if file exist
   * @returns {boolean}
   */
  async exists(): Promise<boolean> {
    return await invoke<boolean>("file_exist", { filePath: this.fileName });
  }

  /**
   * get basename of file or dir
   * @returns {Promise<[string, boolean]>}
   */
  async getBasename(): Promise<[string, boolean]> {
    return await invoke<[string, boolean]>("get_basename", {
      filePath: this.fileName,
    });
  }

  /**
   * Read metadata of a file
   * @returns {Promise<FileMetaData>}
   */
  async getMetadata(): Promise<FileMetaData> {
    return await invoke<FileMetaData>("get_file_meta", {
      filePath: this.fileName,
    });
  }

  /**
   * Check if given path is file
   * @returns {Promise<boolean>}
   */
  async isFile(): Promise<boolean> {
    return await invoke<boolean>("is_file", { path: this.fileName });
  }

  /**
   * Create file if it doesn't exist
   * @returns {Promise<void>}
   */
  async createFile(): Promise<void> {
    if (typeof this.fileName === "string") {
      if (hasFs) {
        const dirPath = await getDirPath(this.fileName);
        await invoke("create_dir_recursive", { dirPath });
        return await invoke("create_file", { filePath: this.fileName });
      } else {
        return;
      }
    }
  }

  /**
   * write to file
   * @returns false if it could not be written
   */
  async writeFile(text: string): Promise<boolean | void> {
    if (typeof this.fileName === "string") {
      if (hasFs) {
        return await invoke("write_file", { filePath: this.fileName, text });
      } else {
        return;
      }
    }
  }

  /**
   * delete file
   * @returns boolean, if deleted
   */
  async deleteFiles(): Promise<boolean> {
    return await invoke<boolean>("delete_files", { paths: [this.fileName] });
  }
}

export default FileAPI;
