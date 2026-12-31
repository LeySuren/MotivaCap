import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Database,
  Download,
  Eye,
  EyeOff,
  FileUp,
  HardDrive,
  Keyboard,
  LayoutGrid,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  Upload,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type { ThemeMode, WebDavConfig } from '@/types';
import { useRollStore } from '@/store/useRollStore';
import { THEME_PALETTES } from '@/core/themes';
import type { LoadMarkdownBatchResult } from '@/core/markdownImport';
import { isTauriRuntime } from '@/storage';
import {
  DEFAULT_QUICK_CAPTURE_SHORTCUT,
  formatAcceleratorLabel,
  isDesktopTauriRuntime,
  keyboardEventToAccelerator,
  openDesktopQuickCaptureWindow,
  syncDesktopCloseToTray,
  syncDesktopQuickCaptureShortcut,
} from '@/core/desktopQuickCapture';
import {
  hasAndroidQuickCaptureBridge,
  isAndroidApp,
  openAndroidQuickCaptureDialog,
  requestAddAndroidQuickSettingsTile,
  requestPinAndroidQuickCaptureWidget,
} from '@/core/androidBridge';

type SettingsTab = 'appearance' | 'sync' | 'data';

const MODE_OPTIONS: { id: ThemeMode; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'system', label: '跟随系统', icon: Monitor },
  { id: 'light', label: '白天模式', icon: Sun },
  { id: 'dark', label: '夜间模式', icon: Moon },
];

const SETTINGS_TABS: { id: SettingsTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'sync', label: '云同步', icon: Cloud },
  { id: 'data', label: '导入与备份', icon: HardDrive },
];

export const BackupModal: React.FC = () => {
  const backupOpen = useRollStore((s) => s.backupOpen);
  const setBackupOpen = useRollStore((s) => s.setBackupOpen);
  const settings = useRollStore((s) => s.settings);
  const driverName = useRollStore((s) => s.driverName);
  const updateSettings = useRollStore((s) => s.updateSettings);
  const exportZip = useRollStore((s) => s.exportZip);
  const importZip = useRollStore((s) => s.importZip);
  const openMarkdownImportModal = useRollStore((s) => s.openMarkdownImportModal);
  const notify = useRollStore((s) => s.notify);
  const syncStatus = useRollStore((s) => s.syncStatus);
  const syncError = useRollStore((s) => s.syncError);
  const syncNow = useRollStore((s) => s.syncNow);
  const testWebDav = useRollStore((s) => s.testWebDav);

  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');
  const [busy, setBusy] = useState(false);
  const [testingDav, setTestingDav] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [davDraft, setDavDraft] = useState<WebDavConfig>(settings.webdav);
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mdInputRef = useRef<HTMLInputElement | null>(null);

  const desktopNative = isDesktopTauriRuntime();
  const androidNative = isAndroidApp() && hasAndroidQuickCaptureBridge();
  const activeShortcut = settings.quickCaptureShortcut || DEFAULT_QUICK_CAPTURE_SHORTCUT;
  const closeToTrayEnabled = settings.closeToTray ?? true;

  useEffect(() => {
    if (!recordingShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingShortcut(false);
        return;
      }
      const accel = keyboardEventToAccelerator(e);
      if (!accel) return;
      setRecordingShortcut(false);
      void (async () => {
        try {
          await syncDesktopQuickCaptureShortcut(accel);
          await updateSettings({ quickCaptureShortcut: accel });
          notify(`已将全局速记快捷键设为 ${formatAcceleratorLabel(accel)}`, 'success');
        } catch (err) {
          notify(
            err instanceof Error ? err.message : '注册全局快捷键失败，请换一个组合键',
            'error'
          );
        }
      })();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingShortcut, updateSettings, notify]);

  useEffect(() => {
    if (backupOpen) {
      setDavDraft(settings.webdav);
      setShowPassword(false);
    }
  }, [backupOpen, settings.webdav]);

  const saveDavDraft = async (next: WebDavConfig) => {
    setDavDraft(next);
    await updateSettings({ webdav: next });
  };

  const handleTestWebDav = async () => {
    try {
      setTestingDav(true);
      await saveDavDraft(davDraft);
      const msg = await testWebDav(davDraft);
      notify(msg, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setTestingDav(false);
    }
  };

  const handleManualSync = async () => {
    const next = { ...davDraft, enabled: true };
    await saveDavDraft(next);
    await syncNow({ silent: false });
  };

  const formattedLastSync = settings.lastSyncedAt
    ? new Date(settings.lastSyncedAt).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '尚未同步';

  const handleExport = async () => {
    try {
      setBusy(true);
      const blob = await exportZip();
      const timestamp = new Date().toISOString().slice(0, 10);
      const filename = `motivacap-backup-${timestamp}.zip`;

      if (isTauriRuntime()) {
        try {
          const { save } = await import('@tauri-apps/plugin-dialog');
          const { writeFile } = await import('@tauri-apps/plugin-fs');
          const savePath = await save({
            defaultPath: filename,
            filters: [{ name: 'MotivaCap Backup', extensions: ['zip'] }],
          });
          if (savePath) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            await writeFile(savePath, bytes);
            notify('已导出标准 Markdown + 图片备份包', 'success');
          }
          return;
        } catch {
          // Fallback to browser download below if dialog unavailable on mobile
        }
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notify('已导出标准 Markdown + 图片备份包', 'success');
    } catch (err) {
      notify(`导出失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setBusy(true);
      await importZip(file);
      setBackupOpen(false);
    } catch (err) {
      notify(`导入失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handleMdBatch = (res: LoadMarkdownBatchResult) => {
    if (res.drafts.length > 0) {
      openMarkdownImportModal(res.drafts);
      return;
    }
    if (res.errors.length > 0) {
      notify(res.errors[0], 'error');
    } else if (res.skipped.length > 0) {
      notify('请选择 .md / .markdown / .txt 格式文件', 'error');
    }
  };

  const handlePickMarkdown = async () => {
    const { pickDesktopMarkdownFiles } = await import('@/core/markdownImport');
    const desktopRes = await pickDesktopMarkdownFiles();
    if (desktopRes !== null) {
      handleMdBatch(desktopRes);
      return;
    }
    mdInputRef.current?.click();
  };

  const handleBrowserMdFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const { loadMarkdownDraftsFromBrowserFiles } = await import('@/core/markdownImport');
      const res = await loadMarkdownDraftsFromBrowserFiles(files);
      handleMdBatch(res);
    }
    e.target.value = '';
  };

  if (!backupOpen) return null;

  return (
    <div
      className="mc-fade-in fixed inset-0 z-40 flex items-end justify-center p-0 sm:items-center sm:p-4 sm:backdrop-blur-xs"
      style={{ backgroundColor: 'var(--bg-overlay)' }}
      onClick={() => setBackupOpen(false)}
      data-testid="settings-modal"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mc-sheet-in flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl sm:rounded-3xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
            <Settings className="h-4 w-4 text-[var(--accent)]" />
            <span>设置</span>
            <span className="rounded-full bg-[var(--secondary-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
              v0.5.3
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBackupOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-card-subtle)] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            aria-label="关闭设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3 Clean Settings Tabs */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] px-5 py-2.5">
          <div className="grid grid-cols-3 gap-1 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-1">
            {SETTINGS_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center justify-center gap-1.5 rounded-xl py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                  data-testid={`settings-tab-${tab.id}`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Content */}
        <div className="roll-scroll min-h-0 flex-1 overflow-y-auto p-5">
          {activeTab === 'appearance' && (
            <div className="space-y-5">
              {/* Theme Mode Switcher */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  日夜显示模式
                </h3>
                <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-1">
                  {MODE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = settings.themeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => void updateSettings({ themeMode: opt.id })}
                        className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-[var(--bg-pill-active)] text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                        data-testid={`theme-mode-${opt.id}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Built-in Color Palettes */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  界面配色方案
                </h3>
                <div className="space-y-1.5">
                  {THEME_PALETTES.map((palette) => {
                    const active = settings.themePalette === palette.id;
                    return (
                      <button
                        key={palette.id}
                        type="button"
                        onClick={() => {
                          void updateSettings({ themePalette: palette.id });
                          notify(`已切换为「${palette.name}」配色`, 'info');
                        }}
                        className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition-colors active:scale-[0.99] ${
                          active
                            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] hover:border-[var(--border-strong)]'
                        }`}
                        data-testid={`theme-palette-${palette.id}`}
                      >
                        <div
                          className="flex h-8 w-[64px] shrink-0 overflow-hidden rounded-xl border border-black/10 shadow-xs dark:border-white/12"
                          aria-hidden="true"
                        >
                          <div
                            className="flex flex-1 items-center justify-center"
                            style={{ backgroundColor: palette.light.canvas }}
                          >
                            <span
                              className="h-3 w-3 rounded-full shadow-xs ring-1 ring-black/10"
                              style={{ backgroundColor: palette.light.accent }}
                            />
                          </div>
                          <div
                            className="flex flex-1 items-center justify-center border-l border-black/10"
                            style={{ backgroundColor: palette.dark.canvas }}
                          >
                            <span
                              className="h-3 w-3 rounded-full shadow-xs ring-1 ring-white/15"
                              style={{ backgroundColor: palette.dark.accent }}
                            />
                          </div>
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            {palette.name}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                            {palette.subtitle}
                          </div>
                        </div>

                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border-strong)] bg-transparent text-transparent'
                          }`}
                        >
                          <Check className="h-3 w-3 stroke-[3]" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* System-Level Quick Capture Controls (Desktop Global Shortcut & Tray / Android Tile & Widget) */}
              {!isAndroidApp() && (
                <div
                  className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4"
                  data-testid="quick-capture-desktop-settings"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />
                      全局极速新建卡片
                    </div>
                    {desktopNative && (
                      <button
                        type="button"
                        onClick={() => void openDesktopQuickCaptureWindow()}
                        className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-soft-text)] transition hover:bg-[var(--accent-soft-hover)] active:scale-95"
                        data-testid="quick-capture-test-btn"
                      >
                        试弹一下
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    在任意软件中按下快捷键或点击托盘图标，瞬弹无边框速记框，记录内容自动归入画布「Unsorted」收集框。
                  </p>

                  {/* Shortcut Recorder Row */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      全局唤起快捷键
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setRecordingShortcut((v) => !v)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                          recordingShortcut
                            ? 'animate-pulse border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-soft-text)]'
                            : 'border-[var(--border-strong)] bg-[var(--bg-card-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                        }`}
                        data-testid="quick-capture-shortcut-btn"
                      >
                        {recordingShortcut
                          ? '请按下组合键（Esc 取消）'
                          : formatAcceleratorLabel(activeShortcut)}
                      </button>
                      {activeShortcut !== DEFAULT_QUICK_CAPTURE_SHORTCUT && (
                        <button
                          type="button"
                          title="恢复默认快捷键"
                          aria-label="恢复默认快捷键"
                          onClick={() => {
                            void (async () => {
                              try {
                                await syncDesktopQuickCaptureShortcut(
                                  DEFAULT_QUICK_CAPTURE_SHORTCUT
                                );
                                await updateSettings({
                                  quickCaptureShortcut: DEFAULT_QUICK_CAPTURE_SHORTCUT,
                                });
                                notify('已恢复默认全局速记快捷键', 'info');
                              } catch (err) {
                                notify(
                                  err instanceof Error ? err.message : '恢复默认快捷键失败',
                                  'error'
                                );
                              }
                            })();
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-control-hover)] hover:text-[var(--text-primary)]"
                          data-testid="quick-capture-shortcut-reset-btn"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Close-to-Tray Toggle */}
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
                    <div>
                      <div className="text-xs font-medium text-[var(--text-primary)]">
                        关闭主窗口时常驻托盘
                      </div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">
                        保持后台极速待命，右键托盘图标可彻底退出
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={closeToTrayEnabled}
                      onClick={() => {
                        const next = !closeToTrayEnabled;
                        void syncDesktopCloseToTray(next);
                        void updateSettings({ closeToTray: next });
                      }}
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        closeToTrayEnabled ? 'bg-[var(--accent)]' : 'bg-[var(--secondary-soft)]'
                      }`}
                      data-testid="quick-capture-close-to-tray-toggle"
                    >
                      <span
                        className={`block h-4.5 w-4.5 translate-y-[0.5px] rounded-full bg-white shadow transition-transform ${
                          closeToTrayEnabled ? 'translate-x-5.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              )}

              {androidNative && (
                <div
                  className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4"
                  data-testid="quick-capture-android-settings"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />
                      系统级极速新建卡片
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        openAndroidQuickCaptureDialog();
                      }}
                      className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-soft-text)] transition active:scale-95"
                    >
                      预览速记框
                    </button>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    无需打开主界面，直接通过右上角下拉控制中心磁贴或桌面小组件秒记灵感，自动收集至画布「Unsorted」框。
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const ok = requestAddAndroidQuickSettingsTile();
                        if (!ok) {
                          notify('请在右上角下拉控制中心点「编辑」，手动添加「MotivaCap 速记」磁贴', 'info');
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs font-semibold text-[var(--accent-soft-text)] transition active:scale-[0.99]"
                      data-testid="android-add-qs-tile-btn"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      添加到右上角控制中心磁贴
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const ok = requestPinAndroidQuickCaptureWidget();
                        if (!ok) {
                          notify('长按手机桌面空白处 → 添加小组件 → 选择「MotivaCap 速记」', 'info');
                        }
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-primary)] transition active:scale-[0.99]"
                      data-testid="android-pin-widget-btn"
                    >
                      <LayoutGrid className="h-3.5 w-3.5 text-[var(--accent)]" />
                      添加 Flomo 风格桌面小组件
                    </button>
                  </div>
                </div>
              )}

              {/* Desktop-only Keyboard Shortcuts Cheat-Sheet */}
              <div className="hidden space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4 sm:block">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                  <Keyboard className="h-3.5 w-3.5 text-[var(--accent)]" />
                  桌面快捷键
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 pt-1 text-[11.5px] text-[var(--text-secondary)]">
                  <div className="flex justify-between">
                    <span>全局极速建卡</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">
                      {formatAcceleratorLabel(activeShortcut)}
                    </kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>上 / 下一张卡</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">↑ / ↓</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>返回上一层</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">← / Esc</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>展开全文阅读</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">O</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>新建卡片</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">Cmd + N</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>编辑当前卡</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">E</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>管理双链</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">L</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>自动轮播开关</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">Space</kbd>
                  </div>
                  <div className="flex justify-between">
                    <span>全局搜索</span>
                    <kbd className="rounded bg-[var(--secondary-soft)] px-1.5 text-[var(--text-primary)]">Cmd + K</kbd>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'sync' && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Cloud className="h-4 w-4 text-[var(--accent)]" />
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        WebDAV 多端自动同步
                      </h3>
                      <p className="text-[10.5px] text-[var(--text-muted)]">
                        兼容坚果云 / 群晖 NAS / Nextcloud / Alist · 上次同步：{formattedLastSync}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={davDraft.enabled}
                    onClick={() => void saveDavDraft({ ...davDraft, enabled: !davDraft.enabled })}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                      davDraft.enabled ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                    }`}
                    data-testid="webdav-enable-toggle"
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-xs transition-transform ${
                        davDraft.enabled ? 'translate-x-5.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-medium text-[var(--text-secondary)]">
                      WebDAV 目录地址
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        void saveDavDraft({
                          ...davDraft,
                          baseUrl: 'https://dav.jianguoyun.com/dav/Rollidea/',
                        })
                      }
                      className="text-[11px] font-medium text-[var(--accent)] hover:underline"
                    >
                      填入坚果云模板
                    </button>
                  </div>
                  <input
                    type="url"
                    value={davDraft.baseUrl}
                    onChange={(e) => setDavDraft((prev) => ({ ...prev, baseUrl: e.target.value }))}
                    onBlur={() => void saveDavDraft(davDraft)}
                    placeholder="https://dav.jianguoyun.com/dav/Rollidea/"
                    className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={davDraft.username}
                      onChange={(e) =>
                        setDavDraft((prev) => ({ ...prev, username: e.target.value }))
                      }
                      onBlur={() => void saveDavDraft(davDraft)}
                      placeholder="WebDAV 账号 / 邮箱"
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                    />
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={davDraft.password}
                        onChange={(e) =>
                          setDavDraft((prev) => ({ ...prev, password: e.target.value }))
                        }
                        onBlur={() => void saveDavDraft(davDraft)}
                        placeholder="应用专用密码"
                        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] py-2 pr-8 pl-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none focus:border-[var(--accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        aria-label="切换密码显隐"
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                {syncError && (
                  <p
                    className="rounded-xl border px-3 py-2 text-[11px]"
                    style={{
                      borderColor: 'var(--danger-border)',
                      backgroundColor: 'var(--danger-soft)',
                      color: 'var(--danger-text)',
                    }}
                  >
                    {syncError}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={testingDav || syncStatus === 'syncing'}
                    onClick={() => void handleTestWebDav()}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                  >
                    <Wifi className="h-3.5 w-3.5 text-[var(--accent)]" />
                    {testingDav ? '测试中…' : '测试连接'}
                  </button>
                  <button
                    type="button"
                    disabled={testingDav || syncStatus === 'syncing'}
                    onClick={() => void handleManualSync()}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] py-2 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncStatus === 'syncing' ? 'animate-spin' : ''}`}
                    />
                    {syncStatus === 'syncing' ? '同步中…' : '立即同步'}
                  </button>
                </div>
              </div>
              <p className="px-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                开启后，修改卡片会在 3 秒后静默推送，切回前台自动增量拉取；也可在侧边栏底部随时一键手动同步。
              </p>
            </div>
          )}

          {activeTab === 'data' && (
            <div className="space-y-5">
              {/* Local Markdown Import */}
              <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  导入本地 Markdown 卡片 (.md)
                </h3>
                <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  支持单选或多选 `.md` 文件批量建卡（桌面端也可直接拖入窗口），自动解析 Frontmatter 标题、标签与本地图片。
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePickMarkdown()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--accent-soft-border)] bg-[var(--accent-soft)] px-4 py-2.5 text-xs font-semibold text-[var(--accent-soft-text)] transition-colors hover:border-[var(--accent)] disabled:opacity-50"
                  data-testid="backup-import-md-btn"
                >
                  <FileUp className="h-4 w-4" />
                  选择本地 .md 文件导入
                </button>
                <input
                  ref={mdInputRef}
                  type="file"
                  multiple
                  accept=".md,.markdown,.mdown,.mkd,.txt,text/markdown,text/plain,*/*"
                  onChange={(e) => void handleBrowserMdFiles(e)}
                  className="hidden"
                />
              </div>

              {/* Backup & Restore */}
              <div className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] p-4">
                <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                  标准 Markdown + 图片备份 (.zip)
                </h3>
                <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  导出包同时包含人类可读的 Markdown 目录与图片原文件，方便跨设备迁移或长期归档。
                </p>
                <div className="grid grid-cols-2 gap-2.5 pt-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleExport()}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-xs font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" />
                    导出 .zip 备份
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-control-hover)] disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />
                    导入 .zip 备份
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".zip,application/zip"
                    onChange={(e) => void handleImportFile(e)}
                    className="hidden"
                  />
                </div>
              </div>

              {/* Storage Engine Info */}
              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card-subtle)] px-4 py-3">
                <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <Database className="h-4 w-4 text-[var(--accent)]" />
                  <span>本地存储引擎</span>
                </div>
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-soft-text)]">
                  {driverName === 'tauri-sqlite' ? 'Tauri SQLite + 本地文件' : '浏览器 IndexedDB'}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
