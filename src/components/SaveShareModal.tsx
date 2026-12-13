import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  Save,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CITY_PRESETS } from '../data/defaultBlueprint';
import type {
  MetroBlueprintSnapshot,
  MetroSaveSlot,
} from '../types/metro';
import { serializeBlueprintToJson } from '../utils/blueprintShare';

interface SaveShareModalProps {
  open: boolean;
  onClose: () => void;
  lastAutoSavedAt: number;
  saveSlots: MetroSaveSlot[];
  onCreateSlot: (name: string) => void;
  onOverwriteSlot: (slotId: string) => void;
  onLoadSlot: (slotId: string) => void;
  onDeleteSlot: (slotId: string) => void;
  exportSnapshot: () => MetroBlueprintSnapshot;
  onImportJson: (rawText: string) => { ok: boolean; error?: string };
}

type ModalTab = 'slots' | 'json';

function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`;
}

export const SaveShareModal: React.FC<SaveShareModalProps> = ({
  open,
  onClose,
  lastAutoSavedAt,
  saveSlots,
  onCreateSlot,
  onOverwriteSlot,
  onLoadSlot,
  onDeleteSlot,
  exportSnapshot,
  onImportJson,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('slots');
  const [slotNameInput, setSlotNameInput] = useState('');
  const [importText, setImportText] = useState('');
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setStatusMsg(null);
    setCopied(false);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose, open]);

  const currentBlueprintJson = useMemo(() => {
    if (!open) return '';
    return serializeBlueprintToJson(exportSnapshot(), true);
  }, [exportSnapshot, open]);

  if (!open) return null;

  const handleCreateSlot = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateSlot(slotNameInput);
    setSlotNameInput('');
    setStatusMsg({ kind: 'ok', text: '已保存至本地浏览器存档槽位。' });
  };

  const handleCopyJson = async () => {
    const compact = serializeBlueprintToJson(exportSnapshot(), false);
    try {
      await navigator.clipboard.writeText(compact);
      setCopied(true);
      setStatusMsg({
        kind: 'ok',
        text: '蓝图 JSON 代码已复制，可直接分享至社群或贴吧。',
      });
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setStatusMsg({
        kind: 'error',
        text: '当前环境受剪贴板权限限制，请从下方文本框手动全选复制。',
      });
    }
  };

  const handleDownloadJson = () => {
    const snap = exportSnapshot();
    const pretty = serializeBlueprintToJson(snap, true);
    const blob = new Blob([pretty], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    link.href = url;
    link.download = `metroforge-${snap.cityPreset}-${now.getFullYear()}${pad(
      now.getMonth() + 1
    )}${pad(now.getDate())}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 800);
    setStatusMsg({ kind: 'ok', text: '已下载轻量化 JSON 蓝图文件。' });
  };

  const handleImportSubmit = () => {
    const res = onImportJson(importText);
    if (!res.ok) {
      setStatusMsg({
        kind: 'error',
        text: res.error ?? '蓝图解析失败。',
      });
      return;
    }
    setImportText('');
    setStatusMsg({ kind: 'ok', text: '蓝图已成功导入并加载至画布。' });
    window.setTimeout(() => onClose(), 600);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const res = onImportJson(content);
      if (!res.ok) {
        setStatusMsg({
          kind: 'error',
          text: res.error ?? '蓝图文件解析失败。',
        });
      } else {
        setStatusMsg({ kind: 'ok', text: `已导入文件「${file.name}」。` });
        window.setTimeout(() => onClose(), 600);
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="本地存档与蓝图分享"
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-slate-700/80 bg-[#131d31] text-slate-100 shadow-2xl">
        {/* 头部与标签切换 */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <Share2 className="h-4 w-4 text-sky-400 shrink-0" />
            <h2 className="text-sm font-semibold tracking-wide text-slate-100 truncate">
              本地存档与蓝图分享
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 rounded-md bg-[#0f172a] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('slots');
                  setStatusMsg(null);
                }}
                className={`h-7 rounded px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'slots'
                    ? 'bg-slate-700 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                本地存档槽位
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('json');
                  setStatusMsg(null);
                }}
                className={`h-7 rounded px-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'json'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                JSON 蓝图导入 / 导出
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="关闭存档与分享窗口"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 提示栏 */}
        {statusMsg && (
          <div
            className={`border-b px-5 py-2 text-xs ${
              statusMsg.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
            }`}
          >
            {statusMsg.text}
          </div>
        )}

        {/* 主体内容 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {activeTab === 'slots' ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#0f172a]/80 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-300">
                  <HardDrive className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                  <span>浏览器自动暂存已开启（刷新页面自动恢复进度）</span>
                </div>
                <span className="font-mono-tabular text-[11px] text-slate-400 shrink-0">
                  最近同步 {formatTimestamp(lastAutoSavedAt)}
                </span>
              </div>

              <form onSubmit={handleCreateSlot} className="flex gap-2">
                <input
                  type="text"
                  value={slotNameInput}
                  maxLength={32}
                  onChange={(e) => setSlotNameInput(e.target.value)}
                  placeholder="输入存档名称（如：上海规划一版、环线测试）"
                  className="h-9 flex-1 rounded-md border border-slate-700 bg-[#0f172a] px-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex h-9 items-center gap-1.5 rounded-md bg-sky-500 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Save className="h-3.5 w-3.5" />
                  新建存档
                </button>
              </form>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>已保存方案（{saveSlots.length} / 24）</span>
                  <span>存储于本地 LocalStorage</span>
                </div>

                {saveSlots.length === 0 ? (
                  <div className="flex h-36 items-center justify-center rounded-md border border-dashed border-slate-800 bg-[#0f172a]/50 text-xs text-slate-500">
                    暂无手动命名存档，可在上方输入方案名后点击「新建存档」
                  </div>
                ) : (
                  <div className="space-y-2">
                    {saveSlots.map((slot) => (
                      <div
                        key={slot.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-800 bg-[#0f172a]/75 px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {slot.name}
                            </span>
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 shrink-0">
                              {CITY_PRESETS[slot.cityPreset]?.name ?? '自定义'}
                            </span>
                          </div>
                          <div className="font-mono-tabular mt-1 text-[11px] text-slate-400">
                            {slot.lineCount} 条线路 · {slot.stationCount} 座车站
                            <span className="mx-1.5">·</span>
                            保存于 {formatTimestamp(slot.savedAt)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              onLoadSlot(slot.id);
                              onClose();
                            }}
                            className="inline-flex h-7 items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 text-xs font-medium text-sky-300 transition-colors hover:bg-sky-500/25 cursor-pointer"
                          >
                            <FolderOpen className="h-3 w-3" />
                            读取
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              onOverwriteSlot(slot.id);
                              setStatusMsg({
                                kind: 'ok',
                                text: `已用当前路网覆盖「${slot.name}」。`,
                              });
                            }}
                            className="inline-flex h-7 items-center rounded border border-slate-700 bg-slate-800/80 px-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 cursor-pointer"
                          >
                            覆盖
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSlot(slot.id)}
                            aria-label={`删除存档 ${slot.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded border border-rose-500/30 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* 导出当前路网 */}
              <section className="flex flex-col rounded-md border border-slate-800 bg-[#0f172a]/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    导出当前蓝图 JSON
                  </h3>
                  <span className="text-[11px] text-slate-500">
                    含站名、经纬度与运营参数
                  </span>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCopyJson}
                    className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-sky-500 px-3 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer whitespace-nowrap"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copied ? '已复制代码' : '复制蓝图代码'}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载文件
                  </button>
                </div>

                <textarea
                  readOnly
                  value={currentBlueprintJson}
                  aria-label="当前蓝图 JSON 预览"
                  onFocus={(e) => e.currentTarget.select()}
                  className="font-mono-tabular h-48 w-full resize-none rounded border border-slate-800 bg-[#0b1222] p-2.5 text-[11px] leading-relaxed text-slate-300 focus:border-sky-400 focus:outline-none"
                />
              </section>

              {/* 导入他人分享的蓝图 */}
              <section className="flex flex-col rounded-md border border-slate-800 bg-[#0f172a]/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-200">
                    导入分享蓝图
                  </h3>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                  >
                    <Upload className="h-3 w-3" />
                    选择 .json 文件
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </div>

                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="在此粘贴他人分享的 MetroForge 蓝图 JSON 代码（含线路配色、站点经纬度、敷设方式与发车间隔）…"
                  aria-label="粘贴导入的蓝图 JSON"
                  className="font-mono-tabular h-48 w-full resize-none rounded border border-slate-700 bg-[#0b1222] p-2.5 text-[11px] leading-relaxed text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                />

                <button
                  type="button"
                  onClick={handleImportSubmit}
                  className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  校验并导入路网
                </button>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
