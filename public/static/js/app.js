// THE ARCHIVE — app bootstrap
(function () {
  function protectedRoute(viewFn) {
    return async (params) => {
      const status = await Api.authStatus().catch(() => ({ authenticated: false }));
      if (!status.authenticated) return Router.navigate('/login');
      Store.set({ authenticated: true, configured: status.configured });
      return viewFn(params);
    };
  }

  Router.on('/', () => Router.navigate('/login'));
  Router.on('/login', Views.authGate);
  Router.on('/onboarding', protectedRoute(Views.onboarding));
  Router.on('/dashboard', protectedRoute(Views.dashboard));
  Router.on('/search', protectedRoute(Views.search));
  Router.on('/conversation/:id', protectedRoute(Views.conversation));
  Router.on('/timeline', protectedRoute(Views.timeline));
  Router.on('/collections', protectedRoute(Views.collections));
  Router.on('/collections/:id', protectedRoute(Views.collectionDetail));
  Router.on('/sync', protectedRoute(Views.sync));
  Router.on('/accounts', protectedRoute(Views.accounts));
  Router.on('/import', protectedRoute(Views.import));
  Router.on('/export', protectedRoute(Views.export));
  Router.on('/404', () => Router.navigate('/dashboard'));

  Router.start();
})();
