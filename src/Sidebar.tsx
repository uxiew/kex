// 左侧会话列表。每行只回答三件事：这是哪个会话、在哪个目录和分支（及活跃监听端口）、有没有事要我处理。
// 会话里有多个智能体时只显示最急的那个（等我确认 > 出错 > 完成 > 进行中），点一下就过去。
import { defineComponent, nextTick, watch } from 'vue';
import { basename } from '@kuaw/native';
import { ScrollView, Text, useAnimate, View, type NodeHandle } from '@kuaw/vue';
import { ContextMenu, Sortable, Spinner, Tag, UiIcon, type UiMenuItem } from '@kuaw/ui';
import { agentPriorityRank, collectSessionPaneIds, stateDotClass, type NexSession, type NexStore } from './store.ts';

function summarize(sess: NexSession, store: NexStore) {
  const ids = collectSessionPaneIds(sess);
  let top: (typeof store.state.panes)[number] | undefined;
  let alerts = 0;
  const portSet = new Set<number>();
  for (const id of ids) {
    const snap = store.state.panes[id];
    if (!snap) continue;
    alerts += snap.unreadAlerts;
    for (const p of snap.ports ?? []) portSet.add(p);
    if (agentPriorityRank(snap.agentState) > agentPriorityRank(top?.agentState ?? 'idle')) top = snap;
  }
  const win = sess.windows.find(w => w.id === sess.activeWindowId) ?? sess.windows[0];
  const cur = win ? store.state.panes[win.activePaneId] : undefined;
  const ports = [...portSet].sort((a, b) => a - b);
  return { top, alerts, ports, cwd: cur?.cwd ?? '', branch: cur?.gitBranch ?? '', panes: ids.length, windows: sess.windows.length, paneId: win?.activePaneId ?? 0 };
}

export const Sidebar = defineComponent({
  name: 'Sidebar',
  props: {
    store: { type: Object as () => NexStore, required: true },
  },
  setup(p) {
    const sessRefs = new Map<string, NodeHandle>();
    const sessYs = new Map<string, number>();
    const animSess = useAnimate();

    const bindSessRef = (id: string, el: unknown) => {
      if (el && typeof (el as NodeHandle).measure === 'function') {
        const node = el as NodeHandle;
        sessRefs.set(id, node);
        void node.measure().then(r => { if (r) sessYs.set(id, r.y); });
      } else {
        sessRefs.delete(id);
      }
    };

    watch(
      () => p.store.activeSession.value?.id ?? '',
      (nowId, oldId) => {
        if (!nowId || !oldId || nowId === oldId || p.store.state.prefs.motionProfile === 'off' || p.store.state.sessions.length < 2) return;
        const fromY = sessYs.get(oldId) ?? null;
        void nextTick(async () => {
          for (const [id, n] of sessRefs) {
            void n.measure().then(r => { if (r) sessYs.set(id, r.y); });
          }
          const target = sessRefs.get(nowId);
          const rect = await target?.measure();
          if (rect) sessYs.set(nowId, rect.y);
          if (target && rect && fromY !== null && Math.abs(fromY - rect.y) > 2) {
            const delta = Math.max(-160, Math.min(160, fromY - rect.y));
            void animSess(target, { from: { y: delta }, to: { y: 0 }, duration: 185, easing: 'spring' });
          }
        });
      },
      { flush: 'post' },
    );

    const menuFor = (sess: NexSession, info: ReturnType<typeof summarize>): UiMenuItem[] => [
      { id: 'rename', label: '重命名会话…', icon: 'fileCode', shortcut: 'Ctrl+B $', onSelect: () => p.store.openRenameSession(sess.id) },
      { id: 'new-win', label: '新建标签', icon: 'plus', shortcut: p.store.shortcutFor('window.new'), onSelect: () => { void p.store.createWindow({ sessionId: sess.id }); } },
      { id: 'dup', label: '在相同目录新建会话', icon: 'folder', shortcut: p.store.shortcutFor('session.new'), onSelect: () => { void p.store.createSession({ cwd: info.cwd }); } },
      { id: 'reveal', label: '在文件管理器中显示', icon: 'folderOpen', onSelect: () => { if (info.paneId) void p.store.revealPaneCwd(info.paneId); } },
      { separator: true },
      { id: 'close', label: '关闭会话', icon: 'trash', danger: true, onSelect: () => { void p.store.requestCloseSession(sess.id, 'ui'); } },
    ];

    return () => (
      <View class="col grow p-8 gap-2 bg-surface">
        <ScrollView class="col gap-2 grow">
          <Sortable class="gap-2" items={p.store.state.sessions} itemKey={(x: NexSession) => x.id} onMove={p.store.moveSession}>
            {{ default: ({ item: sess }: { item: NexSession }) => {
              const active = sess.id === p.store.activeSession.value?.id;
              const info = summarize(sess, p.store);
              const st = info.top?.agentState ?? 'idle';
              const waiting = st === 'blocked' || st === 'attention';
              const place = [basename(info.cwd) || info.cwd || '~', info.branch].filter(Boolean).join(' · ');
              const count = info.windows > 1 || info.panes > 1 ? `${info.windows} 页 · ${info.panes} 窗` : '';
              return (
                <ContextMenu items={menuFor(sess, info)}>
                  <View
                    ref={(el: unknown) => bindSessRef(sess.id, el)}
                    role="button"
                    ariaLabel={`切换会话 ${sess.name}`}
                    class={`col gap-3 px-10 py-8 rounded-6 ${active ? 'bg-control' : ''}`}
                    hoverClass="bg-control"
                    activeClass="bg-select"
                    onClick={() => p.store.focusSession(sess.id)}
                  >
                    <View class="row items-center gap-6">
                      <Text class={`text-13 ${active ? 'bold text-text' : 'text-text'} ellipsis grow`}>{sess.name}</Text>
                      {info.ports.slice(0, 2).map(port => (
                        <View
                          key={port}
                          role="button"
                          ariaLabel={`打开端口 ${port}`}
                          onClick={(e: { stopPropagation: () => void }) => { e.stopPropagation(); p.store.openLocalPort(port); }}
                        >
                          <Tag tone="success" size="sm" mono label={`:${port}`} />
                        </View>
                      ))}
                      {st === 'working' ? <Spinner size={11} /> : null}
                      {stateDotClass(st) ? <View class={`w-7 h-7 rounded-4 ${stateDotClass(st)}`} /> : null}
                      {info.alerts > 0 ? <Text class="text-11 mono text-warning">{String(info.alerts)}</Text> : null}
                    </View>
                    <View class="row items-center gap-6">
                      <Text class="text-11 text-muted ellipsis grow">{place}</Text>
                      {count ? <Text class="text-11 text-muted">{count}</Text> : null}
                    </View>
                    {waiting && info.top ? (
                      <Text class="text-11 text-warning ellipsis">
                        {`${info.top.agentName || '智能体'} 在等你${info.top.agentSummary ? `：${info.top.agentSummary}` : ''}`}
                      </Text>
                    ) : null}
                  </View>
                </ContextMenu>
              );
            } }}
          </Sortable>
        </ScrollView>
        <View
          role="button"
          ariaLabel="新建终端会话"
          class="row items-center gap-8 px-10 h-30 rounded-6"
          hoverClass="bg-control"
          activeClass="bg-select"
          onClick={() => { void p.store.createSession(); }}
        >
          <UiIcon name="plus" size={12} class="text-muted" />
          <Text class="text-12 text-muted">新建会话</Text>
        </View>
      </View>
    );
  },
});
