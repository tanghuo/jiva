import { DiffView, DiffModeEnum } from '@git-diff-view/react';
import '@git-diff-view/react/styles/diff-view.css';

export default function ProjectDiff({ path, patch, theme }) {
  return <DiffView data={{ oldFile: { fileName: path }, newFile: { fileName: path }, hunks: [patch] }}
    diffViewMode={DiffModeEnum.Unified} diffViewTheme={theme} diffViewHighlight={false} />;
}
