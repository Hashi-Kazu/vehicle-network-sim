import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

/** 予期しないエラーで画面が真っ白にならないようにする。保存データには触らない */
class Safety extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="crash" role="alert">
        <h1>表示中に問題が起きました</h1>
        <p>保存した内容は消えていません。再読み込みすると、続きから使えます。</p>
        <button className="primary" onClick={() => location.reload()}>再読み込み</button>
      </main>
    );
  }
}

createRoot(document.getElementById('root')!).render(<Safety><App /></Safety>);
