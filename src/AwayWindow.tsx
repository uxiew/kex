// 搬到单独系统窗口里的标签。关掉这个窗口 = 把标签放回主窗口，里面的程序接着跑。
import { defineComponent, onBeforeUnmount, onMounted, watch } from 'vue';
import { useViewport, useWindow, View, Window } from '@kuaw/vue';
import FindBar from './FindBar.vue';
import KeyHud from './KeyHud.vue';
import { useKexKeys } from './keys.ts';
import { SplitTree } from './SplitTree.tsx';
import type { NexStore, NexWindow } from './store.ts';

const props = {
  store: { type: Object as () => NexStore, required: true },
  tab: { type: Object as () => NexWindow, required: true },
} as const;

/** 窗口里面。要单独一个组件：快捷键、视口、useWindow 认的是自己外面那层 <Window> */
const Inside = defineComponent({
  name: 'AwayInside',
  props,
  setup(p) {
    const win = useWindow(), vp = useViewport(), id = p.tab.id, { onKeydown } = useKexKeys(p.store, id);
    /** 记下大小和位置，下次启动还在原处 */
    const remember = async () => {
      const b = await win.getBounds().catch(() => null);
      if (!b || !p.tab.away) return;
      p.tab.away = { width: b.width, height: b.height, x: b.x, y: b.y };
      p.store.scheduleSaveTopology();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    watch(() => [vp.width, vp.height], () => { clearTimeout(timer); timer = setTimeout(remember, 300); });
    watch(() => p.store.state.frontId, (_, was) => { if (was === id) void remember(); }); // 只挪位置没有通知，离开这个窗口时记一次
    onMounted(() => {
      p.store.raisers.set(id, () => { void win.show(); });
      const { x, y } = p.tab.away ?? {};
      if (x !== undefined && y !== undefined) void win.setBounds({ x, y }); // 那块屏幕拔掉了的话，系统层会把它挪回看得见的地方
    });
    onBeforeUnmount(() => { clearTimeout(timer); p.store.raisers.delete(id); });
    return () => (
      <View class="col grow bg-surface" onKeydown={onKeydown}>
        <FindBar store={p.store} me={id} />
        <SplitTree store={p.store} tab={p.tab} />
        <KeyHud store={p.store} me={id} />
      </View>
    );
  },
});

export const AwayWindow = defineComponent({
  name: 'AwayWindow',
  props,
  setup(p) {
    const st = p.store.state, id = p.tab.id, { width, height } = p.tab.away!; // 只取打开时的大小：跟着变的话，用户正拖着窗口边框就会和他抢
    return () => (
      <Window
        title={p.store.tabTitle(p.tab)}
        width={width}
        height={height}
        minWidth={360}
        minHeight={220}
        class="col"
        onClose={() => p.store.bringBack(id)}
        onFocus={() => { st.frontId = id; }}
        onBlur={() => { if (st.frontId === id) st.frontId = ''; }}
      >
        <Inside store={p.store} tab={p.tab} />
      </Window>
    );
  },
});
