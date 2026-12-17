export default {
  async fetch(request, env) {
    return env.APP.fetch(request);
  },
};
