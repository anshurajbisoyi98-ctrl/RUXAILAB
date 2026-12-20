<template>
  <div class="d-flex align-center ga-1 py-1">
    <div class="d-flex flex-column align-start ga-1">
      <v-chip size="small" variant="tonal" :color="task.statusColor">
        <v-icon size="14" start>
          {{ task.completed ? 'mdi-check-circle' : 'mdi-progress-close' }}
        </v-icon>
        {{ task.statusLabel }}
      </v-chip>
      <v-tooltip v-if="edit" location="bottom" :text="editedText">
        <template #activator="{ props: tooltipProps }">
          <span
            v-bind="tooltipProps"
            class="text-caption text-medium-emphasis"
            data-testid="completion-edited"
          >
            <v-icon size="12">mdi-history</v-icon>
            {{ $t('analytics.testDetails.completionEdited') }}
          </span>
        </template>
      </v-tooltip>
    </div>

    <v-menu v-if="editable && started" location="bottom end">
      <template #activator="{ props: menuProps }">
        <v-btn
          v-bind="menuProps"
          icon="mdi-pencil"
          variant="text"
          size="x-small"
          :loading="saving"
          :aria-label="$t('analytics.testDetails.changeCompletion')"
          :title="$t('analytics.testDetails.changeCompletion')"
          data-testid="completion-edit"
          @click.stop
        />
      </template>
      <v-list density="compact">
        <v-list-item
          v-for="option in options"
          :key="option.title"
          :active="option.value === task.completed"
          :prepend-icon="option.icon"
          :title="option.title"
          data-testid="completion-option"
          @click="select(option.value)"
        />
      </v-list>
    </v-menu>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatDateTime } from '@/shared/utils/dateUtils'

const props = defineProps({
  task: {
    type: Object,
    required: true,
  },
  editable: {
    type: Boolean,
    default: false,
  },
  saving: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['change'])

const { t, locale } = useI18n()

const edit = computed(() => props.task.rawTaskAnswer?.completionEdit ?? null)
const started = computed(() => props.task.completed || props.task.attempted)

const options = computed(() => [
  {
    value: true,
    title: t('analytics.completed'),
    icon: 'mdi-check-circle',
  },
  {
    value: false,
    title: t('analytics.couldNotFinish'),
    icon: 'mdi-progress-close',
  },
])

const editedText = computed(() =>
  t('analytics.testDetails.completionEditedHint', {
    date: formatDateTime(edit.value.editedAt, locale.value),
    original: edit.value.original
      ? t('analytics.completed')
      : t('analytics.couldNotFinish'),
  }),
)

const select = (completed) => {
  if (completed !== props.task.completed) emit('change', completed)
}
</script>
