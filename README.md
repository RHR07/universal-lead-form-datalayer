# Universal Lead Form Datalayer by RHR

A Google Tag Manager **web tag** that pushes one clean dataLayer event when a lead form is sent, with the visitor's email, phone and name where the form makes them available.

## Supported forms

| Form | User data |
| --- | --- |
| Contact Form 7, Elementor Pro, Gravity Forms, WPForms | Yes |
| Ninja Forms, Fluent Forms, Formidable Forms, Forminator | Yes |
| HubSpot (new and legacy forms), GoHighLevel, Tally | Yes |
| Webflow, Marketo, Klaviyo | Yes |
| Typeform, Jotform, Calendly | No, these tools do not share it with the page |
| Any other form on the page | Yes, with CSS selectors or a thank-you page |

## Setup

1. In GTM, go to **Templates → Tag Templates → Search Gallery** and add **Universal Lead Form Datalayer by RHR**.
2. Create a tag from the template. Tick the forms your site uses. All of them are off by default.
3. Fire the tag on **All Pages**.
4. Create a **Custom Event** trigger with the event name `generate_lead`, and use it for your GA4, Google Ads and other tags.
5. Send a test lead in Preview mode before you publish.

If your site already pushes `generate_lead`, choose another event name so that leads are not counted twice.

## The event

```js
{
  event: 'generate_lead',
  event_id: 'lead.1790000000000.k3j9x2m1qa',
  form_type: 'contact_form_7',
  form_id: '138',
  form_name: 'Contact form',
  user_data: {
    email: 'jane@example.com',
    phone_number: '+12025550123',
    address: { first_name: 'Jane', last_name: 'Doe' }
  }
}
```

Values that are not available are left out. For Google Ads enhanced conversions, create a Data Layer Variable named `user_data` and use it in a User-Provided Data variable set to **Code**.

`form_type` is one of `contact_form_7`, `elementor`, `gravity_forms`, `wpforms`, `ninja_forms`, `fluent_forms`, `formidable_forms`, `forminator`, `hubspot`, `gohighlevel`, `typeform`, `jotform`, `tally`, `calendly`, `webflow`, `marketo`, `klaviyo` or `other`.

## Other forms

Under **Other forms**, choose what happens after the form is sent, then fill in both fields that appear:

| After sending | Required fields |
| --- | --- |
| It shows a success message | Form CSS selector, success message CSS selector |
| It opens a thank-you / success page | Form CSS selector, part of that page's URL (same domain) |

GTM does not save the tag while one of these fields is empty.

## Thank-you pages of the listed forms

When you tick a WordPress or Webflow form, a **Thank-you / success page URL (optional)** field appears below it. Each form has its own field, so each can have its own page. Fill it in only if that form opens a thank-you or success page on the same domain. Leave it empty if the form shows a message on the same page.

With this field filled in, the event is pushed as soon as the thank-you page loads, so set this tag to fire on **All Pages**. There is no delay. Only if the form is sent but no new page opens within 5 seconds, the event is pushed on the form page instead, so the lead is not lost.

Ninja Forms and the other embedded forms do not have this field. They report the lead themselves.

## Good to know

- **Jotform** forms that redirect after sending are not detected. Use the Thank You page inside the form.
- **GoHighLevel** does not document the messages its forms send. Test your form in Preview mode.
- Forms in an iframe from another domain are detected only if they are in the table above.
- Phone numbers typed without a country code need the **Default country calling code** field.

## Privacy

- User data goes to your page's dataLayer. The tag itself sends nothing to any server.
- You can hash user data, leave it out, or send it only with `ad_user_data` consent.
- For forms that open a new page, the details are kept in the browser's session storage until the next page confirms the lead, for up to 10 minutes.
- The template loads `lead-form-listener.js` from this repository through jsDelivr, fixed to one version.
- You are responsible for your own privacy notice and consent.

## GTM Gallery Status

🟡 Not listed yet

## Support

Open an issue in this repository.

## License

Apache License 2.0
