import {Notification, app, type NotificationConstructorOptions, type NotificationAction} from 'electron';

// Need to persist the notifications, otherwise it is garbage collected and the actions don't trigger
// https://github.com/electron/electron/issues/12690
const notifications = new Set<Notification>();

type Action = {
  action?: () => void | Promise<void>;
} & NotificationAction;

type NotificationOptions = {
  actions?: Action[];
  click?: () => void | Promise<void>;
  show?: boolean;
} & NotificationConstructorOptions;

type NotificationPromise = Promise<void> & {
  show: () => void;
  close: () => void;
};

export const notify = (options: NotificationOptions): NotificationPromise => {
  const notification = new Notification(options);

  notifications.add(notification);

  const promise = new Promise(resolve => {
    if (options.click && typeof options.click === 'function') {
      notification.on('click', () => {
        resolve(options.click?.());
      });
    }

    if (options.actions && options.actions.length > 0) {
      notification.on('action', (_, index) => {
        const button = options.actions?.[index];

        resolve(button?.action && typeof button?.action === 'function' ? button?.action?.() : index);
      });
    }

    notification.on('close', () => {
      resolve(undefined);
    });
  });

  (async () => {
    await promise;
    notifications.delete(notification);
  })();

  (promise as NotificationPromise).show = () => {
    notification.show();
  };

  (promise as NotificationPromise).close = () => {
    notification.close();
  };

  if (options.show ?? true) {
    notification.show();
  }

  return promise as NotificationPromise;
};

notify.simple = async (text: string) => notify({title: app.name, body: text});
