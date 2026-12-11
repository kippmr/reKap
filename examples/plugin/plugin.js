// A reKap plugin: one share service that uploads the export and copies the link it gets back.
// See docs/plugins.md for everything `context` has.
module.exports = {
  shareServices: [
    {
      // The title package.json declares
      title: 'Upload to Example',
      async action(context) {
        context.setProgress('Uploading…');

        // `context.file` stands for the export: reKap sends it, the script never reads it
        const response = await context.request({
          url: 'https://api.example.com/v1/uploads',
          method: 'POST',
          headers: {authorization: `Bearer ${context.config.get('token')}`},
          form: {
            visibility: context.config.get('visibility'),
            file: context.file,
          },
        });

        if (!response.ok) {
          // What is thrown is shown as the reason the export failed
          throw new Error(`example.com answered ${response.status}`);
        }

        context.copyToClipboard(response.json().url);
        context.notify(`The link to your ${context.prettyFormat} is on the clipboard`);
      },
    },
  ],
};
