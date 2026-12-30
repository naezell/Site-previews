// Private service binding only. Never attach this Worker to a public route.
export default {
  fetch(request,env) {
    const path = new URL(request.url).pathname;
    if(request.method !== 'GET' || !/^\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$/.test(path))
      return new Response(null,{status:404});
    return env.IMAGES.fetch(request);
  }
};
