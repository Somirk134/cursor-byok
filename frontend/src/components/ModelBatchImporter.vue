<script setup>
import Button from "@/components/ui/Button.vue";
import Input from "@/components/ui/Input.vue";
import Select from "@/components/ui/Select.vue";
import Tooltip from "@/components/ui/Tooltip.vue";
import { useMessage } from "@/composables/useMessage";
import {
  ANTHROPIC_THINKING_EFFORT_DEFAULT,
  appendModelAdapters,
  appState,
  createEmptyModelAdapter,
  CUSTOM_HEADERS_DEFAULT_JSON,
  EXTRA_PARAMS_DEFAULT_JSON,
  fetchAvailableModelIDs,
  normalizeModelAdapter,
  OPENAI_ENDPOINT_CHAT_COMPLETIONS,
  OPENAI_ENDPOINT_CUSTOM,
  OPENAI_ENDPOINT_RESPONSES,
  OPENAI_EXTRA_PARAMS_DEFAULT_JSON,
  validateModelAdapters,
} from "@/state/appState";
import { computed, reactive, ref, watch } from "vue";

const emit = defineEmits(["close", "imported"]);
const message = useMessage();

const modelTypeTabs = [
  { label: "OpenAI", value: "openai", icon: "icon-[bxl--openai]" },
  { label: "Anthropic", value: "anthropic", icon: "icon-[logos--claude-icon]" },
];

const openAIEndpointOptions = [
  { label: "/v1/responses", value: OPENAI_ENDPOINT_RESPONSES, icon: "icon-[mdi--api]" },
  { label: "/v1/chat/completions", value: OPENAI_ENDPOINT_CHAT_COMPLETIONS, icon: "icon-[mdi--message-text-outline]" },
  { label: "自定义路径", value: OPENAI_ENDPOINT_CUSTOM, icon: "icon-[mdi--pencil-outline]" },
];

const thinkingEffortOptions = [
  { label: "低", value: "low", icon: "icon-[mdi--head-outline]" },
  { label: "中", value: "medium", icon: "icon-[mdi--head-lightbulb-outline]" },
  { label: "高", value: "high", icon: "icon-[mdi--brain]" },
  { label: "极高", value: "xhigh", icon: "icon-[mdi--head-cog-outline]" },
  { label: "Max", value: "max", icon: "icon-[mdi--brain]" },
];

const shared = reactive({
  type: "openai",
  providerName: "",
  baseURL: "",
  apiKey: "",
  openAIEndpoint: OPENAI_ENDPOINT_RESPONSES,
  openAIExtraParamsEnabled: false,
  openAIExtraParamsJSON: OPENAI_EXTRA_PARAMS_DEFAULT_JSON,
  customHeadersEnabled: false,
  customHeadersJSON: CUSTOM_HEADERS_DEFAULT_JSON,
  anthropicExtraParamsEnabled: false,
  anthropicExtraParamsJSON: EXTRA_PARAMS_DEFAULT_JSON,
  anthropicThinkingEffort: ANTHROPIC_THINKING_EFFORT_DEFAULT,
  contextWindowTokens: "",
  maxCompletionTokens: "",
  anthropicMaxTokens: "",
  tooltipData: "备注",
});

const manualModelsText = ref("");
const candidates = ref([]);
const importing = ref(false);
const fetchingModels = ref(false);
const importError = ref("");
let nextCandidateID = 1;

const canFetchModels = computed(() => Boolean(
  shared.type && shared.baseURL.trim() && shared.apiKey.trim(),
));
const selectedCandidates = computed(() => candidates.value.filter((candidate) => candidate.selected && !candidate.existing));
const selectedCount = computed(() => selectedCandidates.value.length);
const candidateCount = computed(() => candidates.value.length);
const allSelectableSelected = computed(() => {
  const selectable = candidates.value.filter((candidate) => !candidate.existing);
  return selectable.length > 0 && selectable.every((candidate) => candidate.selected);
});
const existingIdentityKeys = computed(() => new Set(
  appState.modelAdapters.map((adapter) => buildIdentityKey(adapter)),
));
const displayNameSet = computed(() => new Set(
  appState.modelAdapters.map((adapter) => String(adapter.displayName || "").trim()).filter(Boolean),
));
const sharedContextWindowLabel = computed(() => shared.contextWindowTokens.trim() || "默认上下文");
const sharedMaxOutputLabel = computed(() => {
  const value = shared.type === "anthropic" ? shared.anthropicMaxTokens : shared.maxCompletionTokens;
  return value.trim() || "默认输出";
});

function asPositiveInteger(value) {
  const text = String(value || "").trim();
  if (!/^\d+$/.test(text)) {
    return 0;
  }
  const number = Number(text);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function normalizeModelID(value) {
  return String(value || "").trim();
}

function normalizeBaseURL(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function buildDisplayName(modelID) {
  const providerName = String(shared.providerName || "").trim();
  return providerName ? `${providerName} - ${modelID}` : modelID;
}

function buildIdentityKey(source) {
  const adapter = normalizeModelAdapter(source);
  return [
    adapter.type,
    normalizeBaseURL(adapter.baseURL).toLowerCase(),
    adapter.apiKey,
    adapter.modelID,
    adapter.openAIEndpoint,
  ].join("\u0000");
}

function buildAdapterFromCandidate(candidate) {
  const contextWindowTokens = candidate.contextWindowTokens || shared.contextWindowTokens;
  const maxOutputTokens = candidate.maxCompletionTokens || (shared.type === "anthropic" ? shared.anthropicMaxTokens : shared.maxCompletionTokens);
  const adapter = {
    ...createEmptyModelAdapter(),
    type: shared.type,
    baseURL: shared.baseURL,
    apiKey: shared.apiKey,
    displayName: candidate.displayName,
    modelID: candidate.modelID,
    tooltipData: candidate.tooltipData || shared.tooltipData || "备注",
    contextWindowTokens: asPositiveInteger(contextWindowTokens),
    customHeadersEnabled: shared.customHeadersEnabled,
    customHeadersJSON: shared.customHeadersJSON,
  };

  if (shared.type === "openai") {
    adapter.openAIEndpoint = shared.openAIEndpoint;
    adapter.reasoningEffort = "";
    adapter.maxCompletionTokens = asPositiveInteger(maxOutputTokens);
    adapter.openAIExtraParamsEnabled = shared.openAIExtraParamsEnabled;
    adapter.openAIExtraParamsJSON = shared.openAIExtraParamsJSON;
  } else {
    adapter.openAIEndpoint = "";
    adapter.maxCompletionTokens = 0;
    adapter.anthropicMaxTokens = asPositiveInteger(maxOutputTokens);
    adapter.anthropicThinkingEffort = shared.anthropicThinkingEffort;
    adapter.anthropicExtraParamsEnabled = shared.anthropicExtraParamsEnabled;
    adapter.anthropicExtraParamsJSON = shared.anthropicExtraParamsJSON;
  }

  return normalizeModelAdapter(adapter);
}

function createCandidate(modelID) {
  const normalizedModelID = normalizeModelID(modelID);
  const candidate = reactive({
    key: `candidate-${nextCandidateID}`,
    selected: true,
    sourceModelID: normalizedModelID,
    modelID: normalizedModelID,
    displayName: buildDisplayName(normalizedModelID),
    contextWindowTokens: "",
    maxCompletionTokens: "",
    tooltipData: shared.tooltipData || "备注",
    existing: false,
    error: "",
  });
  nextCandidateID += 1;
  updateCandidateState(candidate);
  if (candidate.existing) {
    candidate.selected = false;
  }
  return candidate;
}

function updateCandidateState(candidate) {
  const adapter = buildAdapterFromCandidate(candidate);
  candidate.existing = existingIdentityKeys.value.has(buildIdentityKey(adapter));
  if (!candidate.modelID.trim()) {
    candidate.error = "模型标识不能为空";
  } else if (!candidate.displayName.trim()) {
    candidate.error = "显示名称不能为空";
  } else if (candidate.displayName.trim() !== candidate.sourceModelID && displayNameSet.value.has(candidate.displayName.trim())) {
    candidate.error = "显示名称已存在，保存时会自动加后缀";
  } else {
    candidate.error = "";
  }
}

function refreshCandidateStates() {
  candidates.value.forEach(updateCandidateState);
}

function mergeModelIDs(modelIDs) {
  importError.value = "";
  const existingIDs = new Set(candidates.value.map((candidate) => candidate.modelID.trim()).filter(Boolean));
  const next = candidates.value.slice();
  for (const item of modelIDs) {
    const modelID = normalizeModelID(item);
    if (!modelID || existingIDs.has(modelID)) {
      continue;
    }
    existingIDs.add(modelID);
    next.push(createCandidate(modelID));
  }
  candidates.value = next;
  refreshCandidateStates();
}

function parseManualModelIDs() {
  return manualModelsText.value
    .split(/[\n,，\s]+/)
    .map((item) => normalizeModelID(item))
    .filter(Boolean);
}

function addManualModels() {
  const modelIDs = parseManualModelIDs();
  if (modelIDs.length === 0) {
    message("请先粘贴模型标识");
    return;
  }
  mergeModelIDs(modelIDs);
}

async function fetchModels() {
  if (!canFetchModels.value || fetchingModels.value) {
    return;
  }
  importError.value = "";
  fetchingModels.value = true;
  try {
    const modelIDs = await fetchAvailableModelIDs({
      type: shared.type,
      baseURL: shared.baseURL,
      apiKey: shared.apiKey,
      customHeadersEnabled: shared.customHeadersEnabled,
      customHeadersJSON: shared.customHeadersJSON,
    });
    if (modelIDs.length === 0) {
      message("没有从服务端获取到模型列表");
      return;
    }
    mergeModelIDs(modelIDs);
  } catch (error) {
    importError.value = error?.message || "获取模型列表失败";
  } finally {
    fetchingModels.value = false;
  }
}

function removeCandidate(candidate) {
  candidates.value = candidates.value.filter((item) => item !== candidate);
}

function toggleAllCandidates() {
  const nextSelected = !allSelectableSelected.value;
  candidates.value.forEach((candidate) => {
    if (!candidate.existing) {
      candidate.selected = nextSelected;
    }
  });
}

function setType(type) {
  shared.type = type;
  if (type === "openai") {
    shared.openAIEndpoint = shared.openAIEndpoint || OPENAI_ENDPOINT_RESPONSES;
  } else if (!shared.anthropicThinkingEffort) {
    shared.anthropicThinkingEffort = ANTHROPIC_THINKING_EFFORT_DEFAULT;
  }
  refreshCandidateStates();
}

function buildSelectedAdapters() {
  return selectedCandidates.value.map((candidate) => buildAdapterFromCandidate(candidate));
}

function validateImportInput(adapters) {
  if (!shared.baseURL.trim()) {
    return "接口地址不能为空";
  }
  if (!shared.apiKey.trim()) {
    return "访问密钥不能为空";
  }
  if (shared.customHeadersEnabled) {
    try {
      const parsed = JSON.parse(shared.customHeadersJSON);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return "自定义请求头 JSON 必须是对象";
      }
      for (const [key, value] of Object.entries(parsed)) {
        if (!String(key).trim() || typeof value !== "string") {
          return "自定义请求头 JSON 的值必须是字符串";
        }
      }
    } catch (_error) {
      return "自定义请求头 JSON 必须是合法 JSON 对象";
    }
  }
  if (shared.type === "openai" && shared.openAIExtraParamsEnabled) {
    try {
      const parsed = JSON.parse(shared.openAIExtraParamsJSON);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return "额外参数 JSON 必须是对象";
      }
    } catch (_error) {
      return "额外参数 JSON 必须是合法 JSON 对象";
    }
  }
  if (shared.type === "anthropic" && shared.anthropicExtraParamsEnabled) {
    try {
      const parsed = JSON.parse(shared.anthropicExtraParamsJSON);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return "Anthropic 额外参数 JSON 必须是对象";
      }
    } catch (_error) {
      return "Anthropic 额外参数 JSON 必须是合法 JSON 对象";
    }
  }
  if (adapters.length === 0) {
    return "请选择要导入的模型";
  }
  return validateModelAdapters([...appState.modelAdapters, ...adapters]);
}

async function saveImport() {
  if (importing.value) {
    return;
  }
  importError.value = "";
  refreshCandidateStates();
  const adapters = buildSelectedAdapters();
  const validationError = validateImportInput(adapters);
  if (validationError) {
    importError.value = validationError;
    message(validationError);
    return;
  }
  importing.value = true;
  try {
    const result = await appendModelAdapters(adapters);
    if (!result.ok) {
      importError.value = result.error;
      message(result.error);
      return;
    }
    const count = result.adapters?.length || adapters.length;
    message(`已导入 ${count} 个模型，可使用测试全部验证`);
    emit("imported", result.adapters || []);
    emit("close");
  } catch (error) {
    importError.value = error?.message || "批量导入失败";
    message(importError.value);
  } finally {
    importing.value = false;
  }
}

watch(
  () => [
    shared.providerName,
    shared.type,
    shared.baseURL,
    shared.apiKey,
    shared.openAIEndpoint,
    shared.contextWindowTokens,
    shared.maxCompletionTokens,
    shared.anthropicMaxTokens,
    shared.tooltipData,
  ],
  () => {
    refreshCandidateStates();
  },
);
</script>

<template>
  <div class="flex h-full min-h-0 flex-col text-[#e5e5e5]">
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-4 scroll-shadow-bottom">
      <div class="flex flex-col gap-4">
        <section class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
          <div class="mb-3 flex items-center justify-between gap-3">
            <div class="text-sm font-medium text-white">服务商信息</div>
            <div class="center-row gap-2">
              <button
                v-for="tab in modelTypeTabs"
                :key="tab.value"
                type="button"
                class="center-row gap-2 rounded-[8px] border px-3 py-2 text-sm transition-colors duration-150"
                :class="shared.type === tab.value
                  ? 'border-[#1ca35a] bg-[#123322] text-white'
                  : 'border-[#343434] bg-[#252525] text-[#a3a3a3] hover:border-[#4a4a4a] hover:text-[#e5e5e5]'"
                @click="setType(tab.value)"
              >
                <span :class="[tab.icon, 'text-[16px]']"></span>
                <span>{{ tab.label }}</span>
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">套餐/服务商名称</span>
              <Input v-model="shared.providerName" placeholder="例如：OpenCodeGo" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">接口地址</span>
              <Input v-model="shared.baseURL" :placeholder="shared.type === 'anthropic' ? '例如：https://api.anthropic.com' : '例如：https://api.openai.com/v1'" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">访问密钥</span>
              <Input v-model="shared.apiKey" type="password" allow-visibility-toggle placeholder="例如：sk-xxxxxx" autocomplete="off" />
            </label>
            <label v-if="shared.type === 'openai'" class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">接口端点</span>
              <Select v-model="shared.openAIEndpoint" :options="openAIEndpointOptions" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">默认上下文窗口</span>
              <Input v-model="shared.contextWindowTokens" placeholder="例如：200000（留空用默认值）" inputmode="numeric" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">默认最大输出 Token</span>
              <Input v-if="shared.type === 'openai'" v-model="shared.maxCompletionTokens" placeholder="例如：65536（留空用默认值）" inputmode="numeric" />
              <Input v-else v-model="shared.anthropicMaxTokens" placeholder="例如：65536（留空用默认值）" inputmode="numeric" />
            </label>
            <label v-if="shared.type === 'anthropic'" class="flex flex-col gap-1">
              <span class="text-sm text-[#d4d4d4]">思考强度</span>
              <Select v-model="shared.anthropicThinkingEffort" :options="thinkingEffortOptions" />
            </label>
            <label class="flex flex-col gap-1 md:col-span-2">
              <span class="text-sm text-[#d4d4d4]">默认备注</span>
              <Input v-model="shared.tooltipData" placeholder="例如：OpenCodeGo 套餐" />
            </label>
          </div>
        </section>

        <section class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
            <div class="mb-2 flex items-center justify-between gap-3">
              <div class="text-sm font-medium text-white">自动拉取</div>
              <Button variant="default" :disabled="fetchingModels || !canFetchModels" @click="fetchModels">
                {{ fetchingModels ? "获取中..." : "获取模型" }}
              </Button>
            </div>
            <div class="text-xs leading-5 text-[#8f8f8f]">使用当前接口地址和访问密钥请求模型列表，适合 OpenAI 兼容服务和 Anthropic。</div>
          </div>

          <div class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
            <div class="mb-2 flex items-center justify-between gap-3">
              <div class="text-sm font-medium text-white">手动粘贴</div>
              <Button variant="default" @click="addManualModels">加入列表</Button>
            </div>
            <textarea
              v-model="manualModelsText"
              rows="4"
              placeholder="gpt-5.5&#10;gpt-5.6&#10;claude-sonnet-4-5"
              class="min-h-[92px] w-full resize-none rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-3 py-2 font-mono text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
            />
          </div>
        </section>

        <section class="min-h-[220px] rounded-[8px] border border-[#343434] bg-[#242424]">
          <div class="flex items-center justify-between gap-3 border-b border-[#343434] px-3 py-2">
            <div class="center-row gap-2 text-sm font-medium text-white">
              <span>待导入模型</span>
              <span class="text-xs font-normal text-[#8f8f8f]">{{ selectedCount }}/{{ candidateCount }} 已选择</span>
            </div>
            <Button variant="default" :disabled="candidateCount === 0" @click="toggleAllCandidates">
              {{ allSelectableSelected ? "取消全选" : "全选" }}
            </Button>
          </div>

          <div v-if="candidateCount === 0" class="flex h-[180px] items-center justify-center text-sm text-[#8f8f8f]">
            先自动获取模型，或手动粘贴模型标识。
          </div>
          <div v-else class="max-h-[320px] overflow-auto">
            <table class="w-full min-w-[1040px] border-collapse text-left text-xs">
              <thead class="sticky top-0 z-10 bg-[#2a2a2a] text-[#a3a3a3]">
                <tr>
                  <th class="w-[46px] px-3 py-2">选择</th>
                  <th class="w-[210px] px-2 py-2">显示名称</th>
                  <th class="w-[220px] px-2 py-2">模型标识</th>
                  <th class="w-[130px] px-2 py-2">上下文</th>
                  <th class="w-[140px] px-2 py-2">输出 Token</th>
                  <th class="w-[260px] px-2 py-2">备注</th>
                  <th class="w-[80px] px-2 py-2">状态</th>
                  <th class="w-[60px] px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="candidate in candidates"
                  :key="candidate.key"
                  class="border-t border-[#343434]"
                  :class="candidate.existing ? 'opacity-60' : ''"
                >
                  <td class="px-3 py-2 align-top">
                    <input
                      v-model="candidate.selected"
                      type="checkbox"
                      class="size-4 accent-[#10AD5D]"
                      :disabled="candidate.existing"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <input
                      v-model="candidate.displayName"
                      class="h-8 w-full rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-2 text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
                      @input="updateCandidateState(candidate)"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <input
                      v-model="candidate.modelID"
                      class="h-8 w-full rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-2 font-mono text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
                      @input="updateCandidateState(candidate)"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <input
                      v-model="candidate.contextWindowTokens"
                      inputmode="numeric"
                      :placeholder="sharedContextWindowLabel"
                      class="h-8 w-full rounded-[6px] border px-2 text-xs outline-none focus:border-[#10AD5D] placeholder:text-[#8f8f8f]/65"
                      :class="candidate.contextWindowTokens ? 'border-[#3f3f3f] bg-[#1f1f1f] text-[#e5e5e5]' : 'border-[#343434] bg-[#1b1b1b] text-[#bdbdbd]'"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <input
                      v-model="candidate.maxCompletionTokens"
                      inputmode="numeric"
                      :placeholder="sharedMaxOutputLabel"
                      class="h-8 w-full rounded-[6px] border px-2 text-xs outline-none focus:border-[#10AD5D] placeholder:text-[#8f8f8f]/65"
                      :class="candidate.maxCompletionTokens ? 'border-[#3f3f3f] bg-[#1f1f1f] text-[#e5e5e5]' : 'border-[#343434] bg-[#1b1b1b] text-[#bdbdbd]'"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <textarea
                      v-model="candidate.tooltipData"
                      rows="2"
                      class="min-h-[42px] w-full resize-y rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-2 py-1.5 text-xs leading-4 text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
                    />
                  </td>
                  <td class="px-2 py-2 align-top">
                    <span v-if="candidate.existing" class="text-[#fbbf24]">已存在</span>
                    <Tooltip v-else-if="candidate.error" :content="candidate.error">
                      <span class="text-[#f87171]">需处理</span>
                    </Tooltip>
                    <span v-else class="text-[#10AD5D]">可导入</span>
                  </td>
                  <td class="px-2 py-2 align-top text-right">
                    <button type="button" class="text-[#a3a3a3] hover:text-white" @click="removeCandidate(candidate)">移除</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div v-if="shared.type === 'openai'" class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
            <label class="center-row mb-2 justify-between gap-3 text-sm text-[#d4d4d4]">
              <span>额外参数 JSON</span>
              <input v-model="shared.openAIExtraParamsEnabled" type="checkbox" class="size-4 accent-[#10AD5D]" />
            </label>
            <textarea
              v-if="shared.openAIExtraParamsEnabled"
              v-model="shared.openAIExtraParamsJSON"
              rows="4"
              spellcheck="false"
              class="min-h-[92px] w-full resize-none rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-3 py-2 font-mono text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
            />
            <div v-else class="text-xs text-[#8f8f8f]">未启用，导入的模型不会携带额外参数。</div>
          </div>

          <div v-if="shared.type === 'anthropic'" class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
            <label class="center-row mb-2 justify-between gap-3 text-sm text-[#d4d4d4]">
              <span>Anthropic 额外参数 JSON</span>
              <input v-model="shared.anthropicExtraParamsEnabled" type="checkbox" class="size-4 accent-[#10AD5D]" />
            </label>
            <textarea
              v-if="shared.anthropicExtraParamsEnabled"
              v-model="shared.anthropicExtraParamsJSON"
              rows="4"
              spellcheck="false"
              class="min-h-[92px] w-full resize-none rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-3 py-2 font-mono text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
            />
            <div v-else class="text-xs text-[#8f8f8f]">未启用，导入的模型不会携带额外参数。</div>
          </div>

          <div class="rounded-[8px] border border-[#343434] bg-[#242424] p-3">
            <label class="center-row mb-2 justify-between gap-3 text-sm text-[#d4d4d4]">
              <span>自定义请求头 JSON</span>
              <input v-model="shared.customHeadersEnabled" type="checkbox" class="size-4 accent-[#10AD5D]" />
            </label>
            <textarea
              v-if="shared.customHeadersEnabled"
              v-model="shared.customHeadersJSON"
              rows="4"
              spellcheck="false"
              class="min-h-[92px] w-full resize-none rounded-[6px] border border-[#3f3f3f] bg-[#1f1f1f] px-3 py-2 font-mono text-xs text-[#e5e5e5] outline-none focus:border-[#10AD5D]"
            />
            <div v-else class="text-xs text-[#8f8f8f]">未启用，导入的模型不会携带自定义请求头。</div>
          </div>
        </section>
      </div>
    </div>

    <div class="flex shrink-0 items-center justify-between gap-3 border-t border-[#343434] px-4 py-3">
      <div class="min-w-0 text-xs text-[#f87171]">
        <span v-if="importError">{{ importError }}</span>
      </div>
      <div class="center-row shrink-0 gap-2">
        <Button variant="default" :disabled="importing" @click="emit('close')">取消</Button>
        <Button variant="primary" :disabled="importing || selectedCount === 0" @click="saveImport">
          {{ importing ? "导入中..." : `导入 ${selectedCount} 个模型` }}
        </Button>
      </div>
    </div>
  </div>
</template>
