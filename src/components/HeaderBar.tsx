import React, { useEffect, useRef, useState } from 'react';
import {
  BookmarkCheck,
  ChevronDown,
  Download,
  FileJson,
  FileText,
  FolderOpen,
  HelpCircle,
  Image as ImageIcon,
  MonitorDown,
  Moon,
  Redo2,
  Save,
  Shield,
  Sun,
  Table2,
  Trophy,
  Undo2,
  Upload,
} from 'lucide-react';
import { LABS } from '../engine/labs';

interface HeaderBarProps {
  selectedLab: string;
  onSelectLab: (labId: string) => void;
  onLoadLab: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onOpenMatrix: () => void;
  onOpenChallenges: () => void;
  onOpenSaves: () => void;
  savedCount: number;
  onQuickSave: () => void;
  onOpenDesktop: () => void;
  onOpenHelp: () => void;
  onExportJson: () => void;
  onExportPng: () => void;
  onExportPdf: () => void;
  onImportClick: () => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  selectedLab,
  onSelectLab,
  onLoadLab,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onOpenMatrix,
  onOpenChallenges,
  onOpenSaves,
  savedCount,
  onQuickSave,
  onOpenDesktop,
  onOpenHelp,
  onExportJson,
  onExportPng,
  onExportPdf,
  onImportClick,
  darkMode,
  onToggleTheme,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [exportOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-[#0b1120]/95">
      <div className="mx-auto flex max-w-[1800px] items-center justify-between gap-2.5 px-3 py-2.5">
        {/* Zone 1: Brand wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
            <Shield className="h-4 w-4" />
          </div>
          <span className="font-display text-sm xl:text-base font-bold tracking-tight whitespace-nowrap text-slate-900 dark:text-white">
            NetSim <span className="text-sky-600 dark:text-sky-400">Firewall Lab</span>
          </span>
        </div>

        {/* Zone 2: Lab selector + Navigation links */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 shrink-0">
            <label htmlFor="lab-select" className="sr-only">
              Laboratoire
            </label>
            <select
              id="lab-select"
              value={selectedLab}
              onChange={(e) => onSelectLab(e.target.value)}
              className="h-8 max-w-[180px] 2xl:max-w-[230px] rounded-md border border-slate-300 bg-slate-50 px-2 text-xs font-medium text-slate-800 focus:border-sky-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              {LABS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onLoadLab}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Charger
            </button>
          </div>

          <nav className="hidden lg:flex items-center gap-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <button
              type="button"
              onClick={onOpenMatrix}
              className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 xl:px-2 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Table2 className="h-3.5 w-3.5 text-sky-500" />
              Matrice
            </button>
            <button
              type="button"
              onClick={onOpenChallenges}
              className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 xl:px-2 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Trophy className="h-3.5 w-3.5 text-amber-500" />
              Défis
            </button>
            <button
              type="button"
              onClick={onOpenSaves}
              className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 xl:px-2 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <BookmarkCheck className="h-3.5 w-3.5 text-indigo-400" />
              Sauvegardes ({savedCount})
            </button>
            <button
              type="button"
              onClick={onOpenDesktop}
              className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 xl:px-2 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <MonitorDown className="h-3.5 w-3.5 text-emerald-500" />
              Desktop (.exe)
            </button>
            <button
              type="button"
              onClick={onOpenHelp}
              className="inline-flex h-8 items-center gap-1 rounded-md px-1.5 xl:px-2 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <HelpCircle className="h-3.5 w-3.5 text-slate-400" />
              Aide
            </button>
          </nav>
        </div>

        {/* Zone 3: Workspace actions */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Annuler (Ctrl+Z)"
            aria-label="Annuler"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Rétablir (Ctrl+Y)"
            aria-label="Rétablir"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onQuickSave}
            title="Sauvegarder l'état actuel (Ctrl+S)"
            className="inline-flex h-8 items-center gap-1 rounded-md bg-sky-600 px-2.5 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
          >
            <Save className="h-3.5 w-3.5" />
            Sauvegarder
          </button>

          {/* Export dropdown: JSON / PNG / PDF */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setExportOpen((v) => !v)}
              aria-expanded={exportOpen}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <Download className="h-3.5 w-3.5" />
              Exporter
              <ChevronDown className="h-3 w-3 text-slate-400" />
            </button>
            {exportOpen && (
              <div className="absolute right-0 mt-1.5 w-52 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onExportJson();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FileJson className="h-3.5 w-3.5 text-amber-500" />
                  <span>Projet complet (.json)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onExportPng();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-sky-500" />
                  <span>Schéma réseau (.png)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    onExportPdf();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <FileText className="h-3.5 w-3.5 text-rose-500" />
                  <span>Rapport complet (.pdf)</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onImportClick}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            Importer
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            title={darkMode ? 'Passer au thème clair' : 'Passer au thème sombre'}
            aria-label="Changer de thème"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </header>
  );
};

