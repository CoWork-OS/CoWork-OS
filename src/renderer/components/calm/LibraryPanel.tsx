import { FileHub, type FileHubProps } from "../FileHub";

/** One place for every file CoWork has produced or can reach. */
export function LibraryPanel(props: FileHubProps) {
  return (
    <main className="main-content calm-view calm-library">
      <div className="calm-view-inner">
        <header className="calm-view-header">
          <h1 className="calm-view-title">Library</h1>
          <p className="calm-view-subtitle">The files your sessions made, newest first.</p>
        </header>
        <FileHub {...props} />
      </div>
    </main>
  );
}
