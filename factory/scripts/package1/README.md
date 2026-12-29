# Package 1 preview compiler

Run this offline from the factory directory with Python 3.11+ and ReportLab 4.4.10. Supply a private UTF-8 JSON array and a new output directory outside the repository.

    python scripts/package1/build.py /path/to/jobs.json /path/to/new-catalog

Example of one job

    [{"source":"/path/to/original/index.html","industry":"pool","slug":"example-pool","name":"Example Pool","city":"Bryan","phone":"9795550101","email":"","place":""}]

Use an original trusted one-page preview containing a main element, the noindex directive and a title. Supply a unique lowercase URL slug, a Texas market without the state and a ten-digit US phone. Use an empty string for unknown email, phone or Google Place ID. Without direct contact details include an existing contact section with id contact. Keep local WebP assets alongside index.html. Preserve separate versions under different slugs. Categories are landscaping, pool, pressure_washing, tree_service, fencing, junk_removal and gutter.

Optional owner-approved fields

    {"photos":{"before":{"file":"old.jpg","alt":"Bare front bed"},"after":{"file":"new.jpg","alt":"Front bed with new plants"}},"testimonial":{"quote":"Example only","credit":"Example customer"},"social":{"Facebook":"https://example.org/profile"}}

The compiler preserves original preview scripts and links. Accept only trusted source files. Run it on the original files again when details change. The catalog, coverage CSV and owner material are private. Only the individual previews/slug directory is for customer preview. Check mobile layout, listing identity, SMS support, contact details, image rights, reviews and service claims before handoff. Open each QR destination before printing. Do not publish the proposal as a production site. Remove preview branding, old preview links and indexing restrictions only after final owner approval. The compiler does not send messages, collect submissions, install analytics or change the running Worker.
