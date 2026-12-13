# GLSL Studies

Beatsmaxxer Pro adapts optical, printing and thin-film functions from [GLSL Studies](https://github.com/gokayfem/glsl-studies/tree/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6) by Gökay Aydoğan, copyright 2026, under the [MIT License](./LICENSE.txt).

- [Offset halftone rosette](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/print/lib/05_offset_halftone_rosette.glsl)
- [Misregistered colour separations](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/print/lib/06_misregistered_colour_separations.glsl)
- [Lenticular view-selector sheet](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/optics/lib/02_lenticular_view_selector_sheet.glsl)
- [Ruled diffraction grating](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/optics/lib/03_ruled_diffraction_grating.glsl)
- [Stress fringes between crossed polarizers](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/optics/lib/06_stress_fringes_between_crossed_polarizers.glsl)
- [Fiber optic bundle image relay](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/optics/lib/14_fiber_optic_bundle_image_relay.glsl)
- [Anodized titanium interference finish](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/metals/lib/04_anodized_titanium_interference_finish.glsl)

The WGSL adaptations in `rendering/webgpu/shaders/studyEffects.wgsl.ts` use the original screen, refraction, spectrum, hexagonal lattice and interference equations with new video sampling, routing, modulation and shading. The standalone scenes, scene geometry, hash helpers, reference imagery and tone mapping are excluded. See [upstream credits](https://github.com/gokayfem/glsl-studies/blob/c740fe3fe53a4b3d12ccdbfa1c15ad8a6470ada6/credit.md).
