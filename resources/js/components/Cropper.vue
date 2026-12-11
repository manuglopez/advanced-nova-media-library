<template>
    <Modal :show="image" @modal-close="onCancel" class="modal-cropper">
      <card class="text-center clipping-container max-w-view bg-white rounded-lg shadow-lg overflow-hidden">
        <div v-if="image" class="steps px-4 pt-4">
          <Button
            @click.prevent="goToCrop"
            :variant="stage === 'crop' ? 'solid' : 'outline'"
            :label="__('Recortar / Girar')"
          />
          <span class="steps-arrow" aria-hidden="true">&rarr;</span>
          <Button
            @click.prevent="goToCover"
            :variant="stage === 'cover' ? 'solid' : 'outline'"
            :label="__('Tapar zona')"
          />
        </div>

        <div class="p-4" v-show="stage === 'crop'">
          <Cropper
            v-if="image"
            ref="clipper"
            :stencil-props="configs || {}"
            :src="imageUrl"
            :default-size="cropperDefaultSize"
            @ready="onCropperReady"
          />
        </div>

        <div v-if="image && stage === 'cover'" class="p-4">
          <div class="cover-tools">
            <div class="cover-group">
              <Button
                @click.prevent="setEffect('blur')"
                :variant="effect === 'blur' ? 'solid' : 'outline'"
                :label="__('Desenfoque')"
              />
              <Button
                @click.prevent="setEffect('pixelate')"
                :variant="effect === 'pixelate' ? 'solid' : 'outline'"
                :label="__('Pixelado')"
              />
            </div>
            <div class="cover-group">
              <Button
                @click.prevent="setKind('rect')"
                :variant="zone && zone.kind === 'rect' ? 'solid' : 'outline'"
                :label="__('Rectángulo')"
              />
              <Button
                @click.prevent="setKind('ellipse')"
                :variant="zone && zone.kind === 'ellipse' ? 'solid' : 'outline'"
                :label="__('Círculo')"
              />
              <Button
                @click.prevent="removeZone"
                variant="link"
                :disabled="!zone"
                :label="__('Quitar zona')"
              />
            </div>
          </div>

          <div class="cover-stage">
            <div class="cover-frame" ref="frame">
              <canvas ref="preview" class="cover-canvas"></canvas>
              <div
                v-if="zone"
                class="cover-shape"
                :class="{ 'is-ellipse': zone.kind === 'ellipse' }"
                :style="shapeStyle"
                @pointerdown.prevent="onShapeDown($event, 'move')"
                @pointermove="onShapeMove"
                @pointerup="onShapeUp"
                @pointercancel="onShapeUp"
              >
                <span
                  class="cover-handle"
                  @pointerdown.prevent.stop="onShapeDown($event, 'resize')"
                  @pointermove="onShapeMove"
                  @pointerup="onShapeUp"
                  @pointercancel="onShapeUp"
                ></span>
              </div>
            </div>
          </div>
        </div>

        <div class="bg-30 px-6 py-3 footer rounded-lg">
          <Button
            v-if="!cropAnyway"
            @click.prevent="onCancel"
            variant="link"
            :label="__('Cancel')"
          />

          <Button v-if="!cropAnyway && stage === 'crop'"
            @click.prevent="rotate(-90)"
            variant="action"
            :title="__('Rotate -90')"
            icon="arrow-uturn-left"
          />
          <Button v-if="!cropAnyway && stage === 'crop'"
            @click.prevent="rotate(+90)"
            variant="action"
            :title="__('Rotate +90')"
            icon="arrow-uturn-right"
          />

          <Button
            ref="updateButton"
            @click.prevent="onSave"
            variant="solid"
            :label="__('Update')"
          />
        </div>
      </card>
    </Modal>
</template>

<script>
  import Converter from '../converter';
  import { Cropper } from 'vue-advanced-cropper'
  import 'vue-advanced-cropper/dist/style.css';
  import { Button} from "laravel-nova-ui";
  import {
    applyRegionEffect,
    clampShape,
    fileNameForMime,
    isUntouched,
    wholeImage,
  } from '../regionMask';

  const PREVIEW_MAX_SIDE = 1000;

  export default {
    components: {
      Cropper,
      Button,
    },
    props: {
      image: Object,
      configs: {
        type: Object,
        default: () => ({}),
      },
      mustCrop: {
        type: Boolean,
        default: false
      }
    },
    data: () => ({
      rotationHistory: 0,
      stage: 'crop',
      effect: 'blur',
      zone: null,
      defaultCoordinates: null,
    }),
    computed: {
      mime() {
        // if mime type is set on direct on the file it means it is an already existing image
        // in case  taking mime type from file it means the file has been just uploaded
        return this.image.mime_type || this.image.file.type;
      },
      imageUrl() {
        return this.image ? this.image.__media_urls__.__original__ : null;
      },
      cropAnyway() {
        return (this.image.mustCrop === true) && this.mustCrop;
      },
      /* mustCrop keeps the library's own default crop box; otherwise the box
       * starts on the whole image so "nothing changed" can be detected. */
      cropperDefaultSize() {
        return this.cropAnyway ? undefined : wholeImage;
      },
      shapeStyle() {
        const base = this.coverBase;
        if (!this.zone || !base) {
          return {};
        }
        return {
          left: (this.zone.x / base.width * 100) + '%',
          top: (this.zone.y / base.height * 100) + '%',
          width: (this.zone.w / base.width * 100) + '%',
          height: (this.zone.h / base.height * 100) + '%',
        };
      },
    },
    watch: {
      image: function (newValue) {
        if (newValue) {
          this.$nextTick(() => {
            const button = this.$refs.updateButton;
            const el = button && (button.$el || button);
            if (el && typeof el.focus === 'function') {
              el.focus();
            }
          })
        }
        this.reset();
      },
      zone: { deep: true, handler() { this.schedulePaint(); } },
      effect() { this.schedulePaint(); },
    },
    created() {
      /* Not reactive on purpose: big canvases. */
      this.coverBase = null;
      this.previewBase = null;
      this.paintQueued = false;
      this.drag = null;
    },
    methods: {
      reset() {
        if(this.$refs.clipper && this.image) {
          this.$refs.clipper.rotate(-this.rotationHistory);
        }
        this.rotationHistory = 0;
        this.stage = 'crop';
        this.zone = null;
        this.effect = 'blur';
        this.defaultCoordinates = null;
        this.coverBase = null;
        this.previewBase = null;
      },
      onCropperReady() {
        this.defaultCoordinates = { ...this.$refs.clipper.coordinates };
      },
      rotate(angle) {
        this.$refs.clipper.rotate(angle);
        this.rotationHistory += angle;
      },
      goToCrop() {
        if (this.stage === 'crop') {
          return;
        }
        /* The zone belongs to the crop it was drawn on: crop first, cover after. */
        this.zone = null;
        this.coverBase = null;
        this.previewBase = null;
        this.stage = 'crop';
        /* The cropper was hidden meanwhile: re-measure it (a window resize in
         * «Tapar zona» would otherwise leave it blank). */
        this.$nextTick(() => {
          if (this.$refs.clipper) {
            this.$refs.clipper.refresh();
          }
        });
      },
      goToCover() {
        if (this.stage === 'cover' || !this.$refs.clipper) {
          return;
        }
        const { canvas } = this.$refs.clipper.getResult();
        if (!canvas) {
          return;
        }
        this.coverBase = canvas;

        const scale = Math.min(1, PREVIEW_MAX_SIDE / Math.max(canvas.width, canvas.height));
        const preview = document.createElement('canvas');
        preview.width = Math.max(1, Math.round(canvas.width * scale));
        preview.height = Math.max(1, Math.round(canvas.height * scale));
        const ctx = preview.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(canvas, 0, 0, preview.width, preview.height);
        this.previewBase = preview;

        const side = Math.round(Math.min(canvas.width, canvas.height) * 0.3);
        this.zone = clampShape({
          x: (canvas.width - side) / 2,
          y: (canvas.height - side) / 2,
          w: side,
          h: side,
        }, canvas);
        this.zone.kind = 'rect';
        this.stage = 'cover';
        this.$nextTick(() => this.paint());
      },
      setEffect(effect) {
        this.effect = effect;
      },
      setKind(kind) {
        if (this.zone) {
          this.zone.kind = kind;
          return;
        }
        const base = this.coverBase;
        const side = Math.round(Math.min(base.width, base.height) * 0.3);
        this.zone = {
          ...clampShape({
            x: (base.width - side) / 2,
            y: (base.height - side) / 2,
            w: side,
            h: side,
          }, base),
          kind,
        };
      },
      removeZone() {
        this.zone = null;
      },
      schedulePaint() {
        if (this.paintQueued) {
          return;
        }
        this.paintQueued = true;
        requestAnimationFrame(() => {
          this.paintQueued = false;
          this.paint();
        });
      },
      /* Same effect function as the one used on save, on the reduced copy. */
      paint() {
        const canvas = this.$refs.preview;
        const base = this.previewBase;
        if (this.stage !== 'cover' || !canvas || !base) {
          return;
        }
        if (canvas.width !== base.width || canvas.height !== base.height) {
          canvas.width = base.width;
          canvas.height = base.height;
        }
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(base, 0, 0);
        if (this.zone) {
          const k = base.width / this.coverBase.width;
          /* Strength comes from the full-size zone, scaled to the preview. */
          applyRegionEffect(canvas, {
            x: this.zone.x * k,
            y: this.zone.y * k,
            w: this.zone.w * k,
            h: this.zone.h * k,
            kind: this.zone.kind,
          }, this.effect, {
            strengthFrom: { w: this.zone.w, h: this.zone.h },
            scale: k,
          });
        }
      },
      onShapeDown(event, mode) {
        const frame = this.$refs.frame.getBoundingClientRect();
        this.drag = {
          mode,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          scale: frame.width / this.coverBase.width,
          origin: { x: this.zone.x, y: this.zone.y, w: this.zone.w, h: this.zone.h },
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onShapeMove(event) {
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) {
          return;
        }
        const base = this.coverBase;
        const dx = (event.clientX - drag.startX) / drag.scale;
        const dy = (event.clientY - drag.startY) / drag.scale;
        const o = drag.origin;
        const min = Math.max(8, Math.round(Math.min(base.width, base.height) * 0.03));

        if (drag.mode === 'move') {
          this.zone.x = Math.round(Math.min(Math.max(o.x + dx, 0), base.width - o.w));
          this.zone.y = Math.round(Math.min(Math.max(o.y + dy, 0), base.height - o.h));
        } else {
          this.zone.w = Math.round(Math.min(Math.max(o.w + dx, min), base.width - o.x));
          this.zone.h = Math.round(Math.min(Math.max(o.h + dy, min), base.height - o.y));
        }
      },
      onShapeUp(event) {
        if (this.drag && this.drag.pointerId === event.pointerId) {
          this.drag = null;
        }
      },
      onSave() {
        const clipper = this.$refs.clipper;

        if (!this.cropAnyway && clipper && isUntouched({
          coordinates: clipper.coordinates,
          imageSize: clipper.imageSize,
          rotation: this.rotationHistory,
          zone: this.zone,
          defaultCoordinates: this.defaultCoordinates,
        })) {
          this.$emit('close');
          return;
        }

        let fileData;
        try {
          let canvas;
          if (this.stage === 'cover' && this.coverBase) {
            /* Already the full-size cropped result; the effect only touches
             * the zone box. */
            canvas = this.coverBase;
            if (this.zone) {
              applyRegionEffect(canvas, this.zone, this.effect);
            }
          } else {
            canvas = clipper.getResult().canvas;
          }

          /* The browser falls back to PNG for types it cannot encode (GIF,
           * some WebP, octet-stream): trust what it really produced. */
          const base64 = canvas.toDataURL(this.mime);
          const produced = /^data:([^;,]+)/.exec(base64);
          const mime = produced ? produced[1] : this.mime;
          const fileName = fileNameForMime(this.image.file_name || '', mime);
          const file = Converter(base64, mime, fileName);

          fileData = {
            file,
            __media_urls__: {
              __original__: base64,
              default: base64,
            },
            name: file.name,
            file_name: file.name,
          };
        } catch (error) {
          console.error(error);
          if (window.Nova && typeof window.Nova.error === 'function') {
            window.Nova.error(typeof this.__ === 'function' ? this.__('No se pudo guardar la imagen') : 'No se pudo guardar la imagen');
          }
          return;
        }

        this.$emit('crop-completed', fileData);
        this.$emit('close');
      },
      onCancel() {
        if (this.cropAnyway) {
          this.onSave();
        } else {
          this.$emit('close');
        }
      },
    },
  };
</script>

<style lang="scss" scoped>
  .steps {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
  }

  .cover-tools {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.75rem 1.5rem;
    margin-bottom: 1rem;
  }

  .cover-group {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .cover-stage {
    text-align: center;
  }

  .cover-frame {
    position: relative;
    display: inline-block;
    max-width: 100%;
    line-height: 0;
    touch-action: none;
    user-select: none;
  }

  .cover-canvas {
    display: block;
    max-width: 100%;
    max-height: 60vh;
  }

  .cover-shape {
    position: absolute;
    box-sizing: border-box;
    border: 2px solid #fff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6);
    cursor: move;
    touch-action: none;

    &.is-ellipse {
      border-radius: 50%;
    }
  }

  .cover-handle {
    position: absolute;
    right: -10px;
    bottom: -10px;
    width: 20px;
    height: 20px;
    box-sizing: border-box;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #4099de;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.6);
    cursor: nwse-resize;
    touch-action: none;
  }

  .footer {
    display: flex;
    justify-content: space-between;
  }

  .modal-cropper {
    z-index: 400;
  }

  .max-w-view {
    max-width: calc(100vw - 6.5rem);
  }

  @media (min-aspect-ratio: 4/3) {
    .max-w-view {
      max-width: 60vw;
    }
  }

  .fade-enter-active, .fade-leave-active {
    transition: opacity .3s;
  }
  .fade-enter, .fade-leave-to {
    opacity: 0;
  }
</style>
