<script setup>
import Button from "@/components/ui/Button.vue";
import Card from "@/components/ui/Card.vue";
import ContentModal from "@/components/ui/ContentModal.vue";
import ModelAdapterTestCard from "@/components/ModelAdapterTestCard.vue";
import ModelBatchImporter from "@/components/ModelBatchImporter.vue";
import ModelEditor from "@/components/ModelEditor.vue";
import { useMessage } from "@/composables/useMessage";
import { showModal } from "@/composables/useModal";
import Sortable from "sortablejs";
import {
  appState,
  createEmptyModelAdapter,
  deleteModelAdapterAt,
  deleteModelAdaptersByIDs,
  duplicateModelAdapterAt,
  getModelAdapterTestResultByID,
  reloadUserConfig,
  runModelAdapterTest,
  saveModelAdapterOrder,
  startModelAdapterTest,
  toUserError,
} from "@/state/appState";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";

const BATCH_TEST_CONCURRENCY = 10;
const message = useMessage();

const typeTabs = [
  { label: "全部", value: "all", icon: "icon-[mdi--view-grid-outline]" },
  { label: "OpenAI", value: "openai", icon: "icon-[bxl--openai]" },
  { label: "Anthropic", value: "anthropic", icon: "icon-[logos--claude-icon]" },
];

const activeType = ref("all");
const viewMode = ref("models");
const collapsedGroupKeys = ref(new Set());
const batchTesting = ref(false);
const batchStopping = ref(false);
const batchTotal = ref(0);
const batchCompleted = ref(0);
const editorOpen = ref(false);
const batchImporterOpen = ref(false);
const editorIndex = ref(-1);
const editorAdapter = ref(null);
const editorSession = ref(0);
const modelGrid = ref(null);
const sortSaving = ref(false);
const batchActiveCalls = new Set();
let batchStopRequested = false;
let sortable = null;

const filteredAdapters = computed(() => (
  activeType.value === "all"
    ? appState.modelAdapters
    : appState.modelAdapters.filter((adapter) => adapter.type === activeType.value)
));
const filteredAdapterOrderKey = computed(() =>
  filteredAdapters.value.map((adapter) => adapter.id).join("\n"),
);
const providerGroups = computed(() => {
  const groups = new Map();
  for (const adapter of filteredAdapters.value) {
    const meta = providerGroupMeta(adapter);
    if (!groups.has(meta.key)) {
      groups.set(meta.key, {
        ...meta,
        adapters: [],
      });
    }
    groups.get(meta.key).adapters.push(adapter);
  }
  return Array.from(groups.values()).sort((left, right) => {
    if (left.providerName !== right.providerName) {
      return left.providerName.localeCompare(right.providerName, "zh-Hans-CN");
    }
    return left.host.localeCompare(right.host, "zh-Hans-CN");
  });
});
const viewModeTabs = [
  { label: "模型", value: "models", icon: "icon-[mdi--cube-outline]" },
  { label: "供应商", value: "providers", icon: "icon-[mdi--server-network]" },
];
const batchButtonText = computed(() => {
  if (batchStopping.value) {
    return "停止中...";
  }
  if (!batchTesting.value) {
    return "测试全部";
  }
  return `停止测试 ${batchCompleted.value}/${batchTotal.value}`;
});
const editorTitle = computed(() => (editorIndex.value >= 0 ? "编辑模型配置" : "新增模型配置"));
const emptyStateText = computed(() => (
  activeType.value === "all"
    ? "当前还没有配置任何模型。"
    : `当前还没有配置任何 ${typeLabel(activeType.value)} 模型。`
));

watch(
  () => appState.modelAdapters,
  (adapters) => {
    if (
      activeType.value === "all"
      || adapters.some((adapter) => adapter.type === activeType.value)
    ) {
      return;
    }
    activeType.value = "all";
  },
  { deep: true, immediate: true },
);

function showActionError(title, error) {
  const detail = String(error || "服务错误").trim() || "服务错误";
  message(`${title}：${detail}`);
}

function maskSecret(value) {
  const text = String(value || "").trim();
  if (!text) {
    return "-";
  }
  if (text.length <= 8) {
    return `${"*".repeat(Math.max(text.length - 2, 0))}${text.slice(-2)}`;
  }
  return `${text.slice(0, 4)}****${text.slice(-4)}`;
}

function typeLabel(type) {
  return type === "anthropic" ? "Anthropic" : "OpenAI";
}

function formatHost(value) {
  const text = String(value || "").trim();
  if (!text) {
    return "-";
  }
  try {
    const parsed = new URL(text);
    return parsed.host || text;
  } catch {
    return text.replace(/^https?:\/\//, "");
  }
}

function extractProviderName(adapter) {
  const displayName = String(adapter?.displayName || "").trim();
  const modelID = String(adapter?.modelID || "").trim();
  if (displayName && modelID && displayName.endsWith(` - ${modelID}`)) {
    return displayName.slice(0, -(` - ${modelID}`).length).trim();
  }
  const separatorMatch = displayName.match(/^(.+?)\s[-–—]\s.+$/);
  if (separatorMatch?.[1]) {
    return separatorMatch[1].trim();
  }
  return formatHost(adapter?.baseURL);
}

function providerGroupMeta(adapter) {
  const providerName = extractProviderName(adapter) || typeLabel(adapter?.type);
  const host = formatHost(adapter?.baseURL);
  const endpoint = adapter?.type === "openai" ? String(adapter?.openAIEndpoint || "").trim() : "";
  const key = [adapter?.type || "", host, endpoint, providerName].join("\u0000");
  return {
    key,
    providerName,
    host,
    endpoint,
    type: adapter?.type || "openai",
  };
}

function isGroupCollapsed(group) {
  return collapsedGroupKeys.value.has(group.key);
}

function toggleProviderGroup(group) {
  const next = new Set(collapsedGroupKeys.value);
  if (next.has(group.key)) {
    next.delete(group.key);
  } else {
    next.add(group.key);
  }
  collapsedGroupKeys.value = next;
}

async function deleteProviderGroup(group) {
  if (!group?.adapters?.length) {
    return;
  }
  const confirmed = await showModal({
    title: "删除供应商模型",
    content: `将删除「${group.providerName}」下的 ${group.adapters.length} 个模型配置。此操作不会删除服务商账号，只会移除这些模型配置。`,
    confirmText: "删除",
    cancelText: "取消",
  });
  if (!confirmed) {
    return;
  }
  const result = await deleteModelAdaptersByIDs(group.adapters.map((adapter) => adapter.id));
  if (!result.ok) {
    showActionError("删除失败", result.error);
  }
}

function openEditor(index = -1) {
  editorIndex.value = index;
  editorAdapter.value = index >= 0
    ? appState.modelAdapters[index]
    : {
        ...createEmptyModelAdapter(),
        type: activeType.value === "anthropic" ? "anthropic" : "openai",
      };
  editorSession.value += 1;
  editorOpen.value = true;
}

function closeEditor() {
  if (appState.configSaving) {
    return;
  }
  editorOpen.value = false;
}

function openBatchImporter() {
  batchImporterOpen.value = true;
}

function closeBatchImporter() {
  if (appState.configSaving) {
    return;
  }
  batchImporterOpen.value = false;
}

function handleBatchImported(adapters) {
  const firstType = Array.isArray(adapters) ? adapters.find((adapter) => adapter?.type)?.type : "";
  if (firstType) {
    activeType.value = firstType;
  }
}

function handleEditorSaved(adapter) {
  if (activeType.value !== "all" && adapter?.type) {
    activeType.value = adapter.type;
  }
}

function destroySortable() {
  if (!sortable) {
    return;
  }
  sortable.destroy();
  sortable = null;
}

function syncSortable() {
  const element = modelGrid.value;
  if (!element) {
    destroySortable();
    return;
  }
  if (!sortable || sortable.el !== element) {
    destroySortable();
    sortable = Sortable.create(element, {
      animation: 160,
      dataIdAttr: "data-model-id",
      draggable: ".model-sort-item",
      handle: ".model-sort-handle",
      ghostClass: "opacity-40",
      chosenClass: "!border-[#10AD5D]",
      dragClass: "cursor-grabbing",
      onEnd: (event) => {
        void handleModelSort(event);
      },
    });
  }
  sortable.option(
    "disabled",
    sortSaving.value || appState.configSaving || batchTesting.value,
  );
  sortable.sort(filteredAdapters.value.map((adapter) => adapter.id), false);
}

async function restoreModelOrder(previousAdapters) {
  try {
    await reloadUserConfig({ modelAdaptersOnly: true });
  } catch (_error) {
    appState.modelAdapters = previousAdapters;
  }
}

async function handleModelSort(event) {
  const oldIndex = event.oldDraggableIndex ?? event.oldIndex;
  const newIndex = event.newDraggableIndex ?? event.newIndex;
  if (
    !Number.isInteger(oldIndex)
    || !Number.isInteger(newIndex)
    || oldIndex === newIndex
  ) {
    syncSortable();
    return;
  }

  const reorderedTypeAdapters = filteredAdapters.value.slice();
  const [movedAdapter] = reorderedTypeAdapters.splice(oldIndex, 1);
  if (!movedAdapter || newIndex < 0 || newIndex > reorderedTypeAdapters.length) {
    syncSortable();
    return;
  }
  reorderedTypeAdapters.splice(newIndex, 0, movedAdapter);

  const previousAdapters = appState.modelAdapters.slice();
  let nextAdapters = reorderedTypeAdapters;
  if (activeType.value !== "all") {
    let typeIndex = 0;
    nextAdapters = previousAdapters.map((adapter) => {
      if (adapter.type !== activeType.value) {
        return adapter;
      }
      const nextAdapter = reorderedTypeAdapters[typeIndex];
      typeIndex += 1;
      return nextAdapter;
    });
  }
  nextAdapters = nextAdapters
    .map((adapter, index) => ({
      ...adapter,
      sort: index + 1,
    }));

  sortSaving.value = true;
  appState.modelAdapters = nextAdapters;
  try {
    const result = await saveModelAdapterOrder(nextAdapters.map((adapter) => adapter.id));
    if (!result.ok) {
      await restoreModelOrder(previousAdapters);
      showActionError("排序失败", result.error);
    }
  } catch (error) {
    await restoreModelOrder(previousAdapters);
    showActionError("排序失败", toUserError(error));
  } finally {
    sortSaving.value = false;
    await nextTick();
    syncSortable();
  }
}

watch(
  () => [
    modelGrid.value,
    activeType.value,
    filteredAdapterOrderKey.value,
    appState.configSaving,
    batchTesting.value,
  ],
  () => {
    void nextTick().then(syncSortable);
  },
  { flush: "post" },
);

async function handleDeleteModelAdapter(index) {
  const target = appState.modelAdapters[index];
  if (!target) {
    showActionError("删除失败", "模型配置不存在，无法删除");
    return;
  }
  const result = await deleteModelAdapterAt(index);
  if (!result.ok) {
    showActionError("删除失败", result.error);
  }
}

async function handleDuplicateModelAdapter(index) {
  const target = appState.modelAdapters[index];
  if (!target) {
    showActionError("复制失败", "模型配置不存在，无法复制");
    return;
  }
  const result = await duplicateModelAdapterAt(index);
  if (!result.ok) {
    showActionError("复制失败", result.error);
  }
}

function getAdapterTestResult(adapter) {
  return getModelAdapterTestResultByID(adapter?.id);
}

function isAdapterTesting(adapter) {
  return getAdapterTestResult(adapter)?.status === "running";
}

async function handleTestModelAdapter(adapter) {
  try {
    await runModelAdapterTest(adapter);
  } catch (_error) {
    // 失败结果会通过事件同步到界面，这里不再额外弹窗打断用户。
  }
}

function isCancelError(error) {
  return String(error?.name || "").trim() === "CancelError";
}

async function stopBatchTesting() {
  if (!batchTesting.value || batchStopping.value) {
    return;
  }
  batchStopRequested = true;
  batchStopping.value = true;
  const activeCalls = Array.from(batchActiveCalls);
  await Promise.allSettled(
    activeCalls.map((call) => (typeof call?.cancel === "function" ? call.cancel("batch-stop") : undefined)),
  );
}

async function handleTestAllModelAdapters() {
  if (batchTesting.value) {
    await stopBatchTesting();
    return;
  }
  const adapters = filteredAdapters.value.slice();
  if (adapters.length === 0) {
    return;
  }
  batchStopRequested = false;
  batchTesting.value = true;
  batchStopping.value = false;
  batchTotal.value = adapters.length;
  batchCompleted.value = 0;
  let nextIndex = 0;
  try {
    const workers = Array.from({ length: Math.min(BATCH_TEST_CONCURRENCY, adapters.length) }, async () => {
      while (!batchStopRequested) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        if (currentIndex >= adapters.length) {
          return;
        }
        const adapter = adapters[currentIndex];
        const call = startModelAdapterTest(adapter);
        batchActiveCalls.add(call);
        try {
          await call;
        } catch (error) {
          if (!isCancelError(error) && !batchStopRequested) {
            // 单个失败结果由卡片自行展示，这里继续后续测试。
          }
        } finally {
          batchActiveCalls.delete(call);
          batchCompleted.value += 1;
        }
      }
    });
    await Promise.allSettled(workers);
  } finally {
    batchActiveCalls.clear();
    batchStopRequested = false;
    batchTesting.value = false;
    batchStopping.value = false;
  }
}

onMounted(async () => {
  await reloadUserConfig({ modelAdaptersOnly: true }).catch(() => { });
  await nextTick();
  syncSortable();
});

onBeforeUnmount(() => {
  void stopBatchTesting();
  destroySortable();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col  pt-0 text-[#e5e5e5] overflow-hidden">
    <div class="shrink-0 pb-4">
      <div class="flex items-start justify-between gap-4 px-4">
        <div class="flex min-w-0 flex-col gap-2">
          <div class="center-row flex-wrap gap-2">
            <button
              v-for="tab in typeTabs"
              :key="tab.value"
              type="button"
              class="center-row gap-2 rounded-[8px] border px-3 py-2 text-sm transition-colors duration-150"
              :class="activeType === tab.value
                ? 'border-[#1ca35a] bg-[#123322] text-white'
                : 'border-[#343434] bg-[#252525] text-[#a3a3a3] hover:border-[#4a4a4a] hover:text-[#e5e5e5]'"
              @click="activeType = tab.value"
            >
              <span :class="[tab.icon, 'text-[16px]']"></span>
              <span>{{ tab.label }}</span>
            </button>
          </div>
          <div class="center-row w-fit gap-1 rounded-[8px] border border-[#343434] bg-[#1f1f1f] p-1">
            <button
              v-for="tab in viewModeTabs"
              :key="tab.value"
              type="button"
              class="center-row gap-1.5 rounded-[6px] px-2.5 py-1.5 text-xs transition-colors duration-150"
              :class="viewMode === tab.value
                ? 'bg-[#303030] text-white'
                : 'text-[#8f8f8f] hover:text-[#e5e5e5]'"
              @click="viewMode = tab.value"
            >
              <span :class="[tab.icon, 'text-[14px]']"></span>
              <span>{{ tab.label }}</span>
            </button>
          </div>
        </div>
        <div class="center-row shrink-0 gap-2">
          <Button
            variant="default"
            :disabled="sortSaving || appState.configSaving || (!batchTesting && filteredAdapters.length === 0)"
            @click="handleTestAllModelAdapters"
          >
            {{ batchButtonText }}
          </Button>
          <Button
            variant="default"
            :disabled="sortSaving || appState.configSaving || batchTesting"
            @click="openBatchImporter"
          >批量导入</Button>
          <Button variant="primary" :disabled="sortSaving || appState.configSaving || batchTesting" @click="openEditor()">新增模型</Button>
        </div>
      </div>
    </div>

    <div class="min-h-0 flex-1 ">
      <div v-if="filteredAdapters.length === 0"
        class="flex h-full min-h-[220px] items-center justify-center rounded-[8px]  px-4 text-sm text-[#a3a3a3]">
        {{ emptyStateText }}
      </div>

      <div v-else-if="viewMode === 'models'" class="h-full min-h-0 overflow-y-auto  scroll-shadow-bottom p-4 pt-0">
        <div
          ref="modelGrid"
          class="grid gap-3 pb-1 [grid-template-columns:repeat(auto-fill,minmax(250px,1fr))]"
        >
          <Card
            v-for="(adapter, index) in filteredAdapters"
            :key="adapter.id || `${adapter.baseURL}-${adapter.modelID}-${index}`"
            class="model-sort-item group relative pb-2"
            :data-model-id="adapter.id"
          >
            <button
              type="button"
              class="model-sort-handle w-[30px] h-[30px]  center-row justify-center absolute left-2 top-2 z-10  shrink-0 touch-none cursor-grab rounded-[6px] border border-transparent bg-transparent text-transparent opacity-0 outline-none transition-[opacity,color,border-color,background-color] focus-visible:border-[#10AD5D] focus-visible:bg-[#333333] focus-visible:text-white focus-visible:opacity-100 active:cursor-grabbing group-hover:border-[#454545] group-hover:bg-[#333333] group-hover:text-white group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-30"
              :disabled="sortSaving || appState.configSaving || batchTesting"
              aria-label="拖拽排序"
              title="拖拽排序"
              @click.stop
            >
              <span class="icon-[icon-park-outline--drag] text-[20px]"></span>
            </button>
            <div class="flex  h-[150px] flex-col justify-between gap-3">
              <div class="flex flex-col gap-2.5">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0 flex-1 ">
                    <div class="truncate text-base font-medium text-white">{{ adapter.displayName }}</div>
                    <div class="mt-1 truncate text-sm text-[#8f8f8f]">{{ adapter.modelID }}</div>
                  </div>
                  <span
                    class="center-row shrink-0 gap-1 rounded-[999px] border border-[#3f3f3f] px-[7px] py-[4px] text-[11px] font-medium text-[#cfcfcf]"
                  >
                    <span class="icon-[bxl--openai] text-[14px] !text-white" v-if="adapter.type === 'openai'"></span>
                    <span class="icon-[logos--claude-icon] text-[14px]" v-else></span>
                    <span>{{ typeLabel(adapter.type) }}</span>
                  </span>
                </div>

                <ModelAdapterTestCard
                  compact
                  title="测试"
                  empty-text="未测试"
                  :result="getAdapterTestResult(adapter)"
                />
              </div>

              <div class="center-row flex-wrap justify-end gap-2 pt-0">
                <Button
                  variant="default"
                  :disabled="sortSaving || appState.configSaving || batchTesting || isAdapterTesting(adapter)"
                  @click="handleTestModelAdapter(adapter)"
                >
                  {{ isAdapterTesting(adapter) ? "测试中..." : "测试" }}
                </Button>
                <Button variant="default" :disabled="sortSaving || appState.configSaving" @click="openEditor(appState.modelAdapters.indexOf(adapter))">编辑</Button>
                <Button variant="default" :disabled="sortSaving || appState.configSaving" @click="handleDuplicateModelAdapter(appState.modelAdapters.indexOf(adapter))">复制</Button>
                <Button variant="text" :disabled="sortSaving || appState.configSaving"
                  @click="handleDeleteModelAdapter(appState.modelAdapters.indexOf(adapter))">删除</Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div v-else class="h-full min-h-0 overflow-y-auto scroll-shadow-bottom p-4 pt-0">
        <div class="flex flex-col gap-3 pb-1">
          <Card
            v-for="group in providerGroups"
            :key="group.key"
            class="overflow-hidden !p-0"
          >
            <div class="flex items-center justify-between gap-4 border-b border-[#343434] px-4 py-3">
              <button
                type="button"
                class="center-row min-w-0 flex-1 justify-start gap-3 text-left"
                @click="toggleProviderGroup(group)"
              >
                <span
                  class="icon-[mdi--chevron-down] shrink-0 text-[18px] text-[#8f8f8f] transition-transform"
                  :class="{ '-rotate-90': isGroupCollapsed(group) }"
                ></span>
                <span
                  class="center-row h-[34px] w-[34px] shrink-0 justify-center rounded-[8px] border border-[#3f3f3f] bg-[#1f1f1f]"
                >
                  <span class="icon-[bxl--openai] text-[18px] !text-white" v-if="group.type === 'openai'"></span>
                  <span class="icon-[logos--claude-icon] text-[18px]" v-else></span>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-base font-medium text-white">{{ group.providerName }}</span>
                  <span class="mt-1 block truncate text-xs text-[#8f8f8f]">
                    {{ typeLabel(group.type) }} · {{ group.host }}<template v-if="group.endpoint"> · {{ group.endpoint }}</template> · {{ group.adapters.length }} 个模型
                  </span>
                </span>
              </button>
              <div class="center-row shrink-0 gap-2">
                <Button
                  variant="default"
                  :disabled="sortSaving || appState.configSaving || batchTesting"
                  @click="group.adapters.forEach((adapter) => handleTestModelAdapter(adapter))"
                >测试本组</Button>
                <Button
                  variant="text"
                  :disabled="sortSaving || appState.configSaving || batchTesting"
                  @click="deleteProviderGroup(group)"
                >删除本组</Button>
              </div>
            </div>

            <div v-if="!isGroupCollapsed(group)" class="divide-y divide-[#343434]">
              <div
                v-for="adapter in group.adapters"
                :key="adapter.id"
                class="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div class="min-w-0 flex-1">
                  <div class="truncate text-sm font-medium text-white">{{ adapter.displayName }}</div>
                  <div class="mt-1 truncate font-mono text-xs text-[#8f8f8f]">{{ adapter.modelID }}</div>
                </div>
                <ModelAdapterTestCard
                  compact
                  title="测试"
                  empty-text="未测试"
                  class="w-[220px] shrink-0"
                  :result="getAdapterTestResult(adapter)"
                />
                <div class="center-row shrink-0 gap-2">
                  <Button
                    variant="default"
                    :disabled="sortSaving || appState.configSaving || batchTesting || isAdapterTesting(adapter)"
                    @click="handleTestModelAdapter(adapter)"
                  >{{ isAdapterTesting(adapter) ? "测试中..." : "测试" }}</Button>
                  <Button variant="default" :disabled="sortSaving || appState.configSaving" @click="openEditor(appState.modelAdapters.indexOf(adapter))">编辑</Button>
                  <Button variant="text" :disabled="sortSaving || appState.configSaving" @click="handleDeleteModelAdapter(appState.modelAdapters.indexOf(adapter))">删除</Button>
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  </div>

  <ContentModal
    :open="editorOpen"
    :title="editorTitle"
    size="xl"
    :close-disabled="appState.configSaving"
    @close="closeEditor"
  >
    <ModelEditor
      v-if="editorOpen && editorAdapter"
      :key="editorSession"
      :index="editorIndex"
      :adapter="editorAdapter"
      @saved="handleEditorSaved"
      @close="closeEditor"
    />
  </ContentModal>

  <ContentModal
    :open="batchImporterOpen"
    title="批量导入模型"
    size="xl"
    :close-disabled="appState.configSaving"
    @close="closeBatchImporter"
  >
    <ModelBatchImporter
      v-if="batchImporterOpen"
      @imported="handleBatchImported"
      @close="closeBatchImporter"
    />
  </ContentModal>
</template>
