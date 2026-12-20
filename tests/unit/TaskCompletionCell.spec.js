import { mount } from '@vue/test-utils'
import TaskCompletionCell from '@/ux/UserTest/components/UnmoderatedTestAnalytics/TaskCompletionCell.vue'

jest.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key) => key, locale: { value: 'en' } }),
}))

const slot = { template: '<div><slot /></div>' }
const withActivator = {
  template: '<div><slot name="activator" :props="{}" /><slot /></div>',
}

const mountCell = (task = {}, props = {}) =>
  mount(TaskCompletionCell, {
    props: {
      task: { completed: true, attempted: true, rawTaskAnswer: {}, ...task },
      editable: true,
      ...props,
    },
    global: {
      mocks: { $t: (key) => key },
      stubs: {
        'v-chip': slot,
        'v-icon': slot,
        'v-list': slot,
        'v-menu': withActivator,
        'v-tooltip': withActivator,
        'v-btn': { template: '<button />' },
        'v-list-item': { template: '<button />' },
      },
    },
  })

const find = (wrapper, id) => wrapper.find(`[data-testid="${id}"]`)

describe('TaskCompletionCell', () => {
  it('lets an admin change the outcome', async () => {
    const wrapper = mountCell()
    const options = wrapper.findAll('[data-testid="completion-option"]')

    await options[0].trigger('click')
    expect(wrapper.emitted('change')).toBeUndefined()

    await options[1].trigger('click')
    expect(wrapper.emitted('change')).toEqual([[false]])
  })

  it('is read-only for other roles and for tasks not done', () => {
    expect(
      find(mountCell({}, { editable: false }), 'completion-edit').exists(),
    ).toBe(false)
    expect(
      find(
        mountCell({ completed: false, attempted: false }),
        'completion-edit',
      ).exists(),
    ).toBe(false)
  })

  it('shows when the outcome was changed', () => {
    expect(find(mountCell(), 'completion-edited').exists()).toBe(false)
    expect(
      find(
        mountCell({
          rawTaskAnswer: { completionEdit: { original: true, editedAt: 1 } },
        }),
        'completion-edited',
      ).exists(),
    ).toBe(true)
  })
})
