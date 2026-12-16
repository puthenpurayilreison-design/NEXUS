import React, { useRef } from 'react';
import { FolderOpen, Plus } from 'lucide-react';
import { GlassButton } from '../../components/GlassUI';
import { filesOf, type Incoming } from './bench';

/** The empty bench: what goes in, and the buttons for who does not drag. */
export const DropCard: React.FC<{
  scene: React.ReactNode;
  title: string;
  text: string;
  over: boolean;
  /** Adds the second button. */
  folders?: boolean;
  onFiles: (list: Incoming[], folder: string | null) => void;
  testId: string;
  inputTestId?: string;
  /** Kinds the dialog offers, for tools that take only some. */
  accept?: string;
  button?: string;
  children?: React.ReactNode;
}> = ({ scene, title, text, over, folders, onFiles, testId, inputTestId = `${testId}-input`, accept, button = 'Choose files', children }) => {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { list, folder: name } = filesOf(e.target.files);
    e.target.value = '';
    if (list.length) onFiles(list, name);
  };
  return (
    <section className="nx-card fw-drop" data-over={over} data-testid={testId}>
      {scene}
      <div className="fw-drop-text">
        <h3>{over ? 'Let go anywhere' : title}</h3>
        <p>{text}</p>
        <div className="fw-drop-do">
          <GlassButton variant="primary" onClick={() => files.current?.click()}>
            <Plus className="w-4 h-4" /> {button}
          </GlassButton>
          {folders && (
            <GlassButton variant="secondary" onClick={() => folder.current?.click()}>
              <FolderOpen className="w-4 h-4" /> Choose a folder
            </GlassButton>
          )}
        </div>
        {children}
      </div>
      <input ref={files} type="file" multiple hidden accept={accept} data-testid={inputTestId} onChange={take} />
      {folders && (
        <input
          ref={folder}
          type="file"
          multiple
          hidden
          data-testid={`${testId}-folder`}
          // @ts-expect-error every browser engine NEXUS runs in knows it
          webkitdirectory=""
          onChange={take}
        />
      )}
    </section>
  );
};

/** "Add more" beside a list that already has files. */
export const AddMore: React.FC<{ onFiles: (list: Incoming[], folder: string | null) => void; testId?: string; accept?: string; label?: string; multiple?: boolean }> = ({
  onFiles,
  testId,
  accept,
  label = 'Add more',
  multiple = true,
}) => {
  const files = useRef<HTMLInputElement>(null);
  return (
    <>
      <GlassButton size="sm" variant="ghost" onClick={() => files.current?.click()}>
        <Plus className="w-4 h-4" /> {label}
      </GlassButton>
      <input
        ref={files}
        type="file"
        multiple={multiple}
        accept={accept}
        hidden
        data-testid={testId}
        onChange={(e) => {
          const { list, folder } = filesOf(e.target.files);
          e.target.value = '';
          if (list.length) onFiles(list, folder);
        }}
      />
    </>
  );
};
