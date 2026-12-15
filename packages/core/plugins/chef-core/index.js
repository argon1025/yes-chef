/**
 * The built-in plugin uses the same format as user plugins. Use dependency-free ESM because the app does not build
 * plugins.
 */
export default {
  nodes: {
    notify: {
      // Use "%key%" for UI text. Define each key in package.nls.json (English) and package.nls.ko.json (Korean).
      name: '%node.notify.name%',
      description: '%node.notify.description%',
      input: {
        type: 'object',
        properties: {
          title: { type: 'string', title: '%node.notify.input.title.title%' },
          body: { type: 'string', title: '%node.notify.input.body.title%' },
        },
        required: ['title'],
      },
      // The engine ignores the return value of a node without an output schema.
      async execute({ input }, ctx) {
        await ctx.notify({ title: input.title, body: input.body });
      },
    },
    'set-title': {
      name: '%node.set-title.name%',
      description: '%node.set-title.description%',
      input: {
        type: 'object',
        properties: { title: { type: 'string', title: '%node.set-title.input.title.title%' } },
        required: ['title'],
      },
      // This node produces no result, so the next agent still receives the previous agent's result.
      async execute({ input }, ctx) {
        await ctx.updateTask({ title: input.title });
      },
    },
  },
};
