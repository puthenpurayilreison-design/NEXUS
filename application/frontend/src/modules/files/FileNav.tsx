import React from 'react';
import { Layers, Minimize2, RefreshCw } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { SegmentedGlassBar } from '../../components/GlassUI';

type Tool = 'converter' | 'compressor' | 'images-pdf';

/** The three file tools are one step apart from each other. */
export const FileNav: React.FC<{ value: Tool; onNavigate: (m: ModuleId) => void }> = ({ value, onNavigate }) => {
  const prefix = { converter: 'converter', compressor: 'compressor', 'images-pdf': 'pdf' }[value];
  const id = (t: Tool) => `${prefix}-nav-${t === value ? 'self' : t === 'images-pdf' ? 'pdf' : t}`;
  return (
    <SegmentedGlassBar<Tool>
      layoutId={`${prefix}-nav-seg`}
      size="sm"
      ariaLabel="File tools"
      value={value}
      onChange={(next) => next !== value && onNavigate(next)}
      options={[
        { id: 'converter', label: 'Converter', icon: <RefreshCw className="w-3.5 h-3.5" />, testId: id('converter') },
        { id: 'compressor', label: 'Compressor', icon: <Minimize2 className="w-3.5 h-3.5" />, testId: id('compressor') },
        { id: 'images-pdf', label: 'PDF Studio', icon: <Layers className="w-3.5 h-3.5" />, testId: id('images-pdf') },
      ]}
    />
  );
};
