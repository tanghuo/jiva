import { useState } from "react";
import { Archive, Copy, FolderOpen, History, NotebookText } from "lucide-react";
import { Button } from "./ui/index.js";
import useWikiResource from "./useWikiResource.js";
import "./storageSettings.css";

export default function StorageSettings() {
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState("");
  const { data, error, loading } = useWikiResource("/api/instance", version);
  const directory = data?.dataDir;
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(directory);
      setMessage("已复制目录路径");
    } catch {
      setMessage("暂时无法复制，请选中上面的路径手动复制。");
    }
  }
  return <div id="settings-storage">
    <section className="settings-section">
      <header className="settings-section-header"><FolderOpen size={19} /><h3>当前数据目录</h3></header>
      {loading ? <p role="status">正在读取目录…</p> : directory ? <>
        <div className="storage-path">
          <code dir="auto">{directory}</code>
          <Button onClick={copyPath} size="sm" icon={Copy}>复制路径</Button>
        </div>
        <p role="status">{message || "此目录包含所有空间的笔记、媒体、配置和对话。请妥善保管。"}</p>
      </> : <p role="alert">{error || "未能读取本机路径。"} <Button size="sm" onClick={() => setVersion(n => n + 1)}>重新读取</Button></p>}
    </section>
    <section className="settings-section">
      <header className="settings-section-header"><Archive size={19} /><h3>为整个资料库备份</h3></header>
      <ol>
        <li>复制上方路径，保存正在编辑的内容，完全退出 Jiva 和后台。</li>
        <li>在 Windows 解压目录双击 <code>Backup-Jiva.cmd</code>。源码版运行 <code>npm run backup</code>，其他桌面版用 <code>--library-backup</code> 启动。</li>
        <li>在备份助手中选择数据目录和另一处保存位置，等到显示“已备份并校验”。副本未加密，建议存放在另一块可信的磁盘上。</li>
      </ol>
      <details>
        <summary>如何从副本恢复？</summary>
        <p>在助手中校验副本，关闭应用后将副本中的 <code>data</code> 复制到新位置。用兼容版本指向新位置，确认笔记、图片和视频都能打开。保留原件与副本，避免直接覆盖。</p>
      </details>
    </section>
    <section className="settings-section">
      <header className="settings-section-header"><History size={19} /><h3>升级前的快照</h3></header>
      <p>程序升级数据库前会在 <code>backups</code> 保存快照，保留最近 5 份。快照只包含数据库，恢复图片、视频和配置还需要原文件。</p>
    </section>
    <section className="settings-section">
      <header className="settings-section-header"><NotebookText size={19} /><h3>只带走笔记</h3></header>
      <p>从“全部内容 → 更多操作 → 导出空间笔记”下载 Markdown、标签和包内关联。需要单篇时，在笔记详情的菜单里下载原文。</p>
    </section>
  </div>;
}
