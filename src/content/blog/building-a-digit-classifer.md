---
title: "Predicting across analog and digital worlds"
description: "How I built a program that can classify digits in real life"
date: "2026-11-17"
---

In August, I started wondering what it would take to bring the classic MNIST digit classifier, an ML rite of passage, into the real world. I called the project [GlyphNet](https://github.com/abhirath-a/glyphnet).

The idea seemed straightforward: stick a webcam on a model trained to read digits. I underestimated how much that webcam would change the problem. Lighting, position, scale, tilt, and background noise all vary in ways that clean MNIST images don't prepare you for.

## 1. MNIST itself

Before I worried about the webcam, I needed a model that could recognize digits under _some_ conditions.

A multilayer perceptron (MLP) could take the 784 pixels of a 28 × 28 image as one long vector, but a dense layer doesn't explicitly use the fact that nearby pixels are related. I went with a convolutional neural network (CNN) instead. A CNN uses the same small filter, or kernel, across the image, so it can detect a feature wherever it appears without learning a separate set of weights for each location. That doesn't make it automatically robust to rotation or changes in scale.

At each position, the kernel computes a weighted sum of nearby pixels. Those sums form a feature map. For an input image $$X$$ and kernel $$K$$, the operation is:

$$
Y(i,j)=\sum_m\sum_n X(i+m,j+n)K(m,n)
$$

This is a dot product between the kernel and the patch underneath it. For a 2 × 2 patch with entries $$a, b, c, d$$ and a kernel with entries $$e, f, g, h$$, the result is $$ae + bf + cg + dh$$. The network learns the kernel weights through backpropagation.

### 1.1. Model architecture

I used PyTorch to load training data, write out the training loop, and run it on CUDA.

The model had two convolutional stages to extract features, followed by fully connected layers to classify the digit.

The convolutional stages increased the number of channels from 1 to 32, and then from 32 to 64. In layman's terms, the first stage slides 32 different filters across the black-and-white image to create 32 feature maps that highlight simple lines and edges.

The second stage then uses 64 3D filters, each scanning across all 32 maps at once, to combine those basic edges into 64 new feature maps representing more complex shapes like loops and corners. Across these stages, I incorporated batch normalization to keep the math stable, SiLU activations to help the network learn complex non-linear patterns, and max pooling to shrink the image size and focus on the strongest features.

Max pooling reduces the size of a feature map by keeping the strongest response in each 2 × 2 region. For a region $$R_{ij}$$, that's:

$$
Y(i,j)=\max_{(m,n)\in R_{ij}}X(m,n)
$$

Batch normalization helped stabilize intermediate activations, while SiLU introduced nonlinearity. SiLU multiplies the input by its sigmoid:

$$
\operatorname{SiLU}(x)=x\sigma(x),\qquad \sigma(x)=\frac{1}{1+e^{-x}}
$$

After the convolutional stages, I flattened the resulting feature maps into a vector of 1,600 values.

The first classifier mapped those 1,600 features to 32 hidden units, then to 10 logits, one per digit. The deployed model uses 256 hidden units. At inference time, softmax converts the 10 logits into class probabilities.

$$
P(y=i\mid x)=\frac{e^{z_i}}{\sum_{j=0}^{9}e^{z_j}}
$$

I used the highest-scoring class as the prediction and displayed its probability as model confidence, not as a guarantee that the prediction was right.

## 2. Training the model

PyTorch did most of the heavy lifting. Normalization was probably one of the most important things to pay attention to here as the quality of the data affects the network and how it learns.

Most of my training configuration was pretty arbitrary, except for the loss function: cross-entropy. The lower the probability the model assigns to the correct digit, the higher the loss.

$$
L=-\log P(y\mid x)
$$

In each epoch, I ran a forward pass for every batch, calculated the loss, and used backpropagation to update the weights. I trained on an NVIDIA GTX 1080 using CUDA. For a model this small, I didn't expect much of a speedup over a modern CPU.

Officially, I had finished 50% of this project, but the worst was yet to come.

## 3. MNIST isn't real life

As soon as I had a working model, I fed it some webcam images. This is where the hard part started.

The model expected a centered digit in a 28 × 28 grayscale image. A webcam gives you a full-color frame, and the digit might be a tiny smudge in the corner or big enough to go out of frame. Just shrinking the frame wouldn't solve that.

This was a form of _distribution shift_: the model trained on one kind of image and had to predict on another. I needed a computer vision pipeline to close that gap.

## 4. The computer vision pipeline

I used OpenCV to construct a sequence of image transformations that would hopefully make my webcam images look somewhat like MNIST images.

The stages below follow the early Otsu-based pipeline. Each stage solved a problem (and occasionally introduced another one).

### 4.1. Grayscale

The first step was converting the captured image to grayscale.

The CNN expected a single-channel input, so converting to grayscale gave it the right kind of data and made the next stages simpler: I could work with one intensity per pixel instead of three color channels.

### 4.2. Gaussian blur

Webcams are noisy. This isn't necessarily an issue when you're looking at a webcam feed yourself, but it becomes an issue when a computer has to decide which pixels constitute a digit.

To help compensate for this, I applied a Gaussian blur with a 5 × 5 kernel.

Gaussian blur essentially takes a weighted average of a neighborhood of pixels. Unlike a normal average, it gives more weight to the pixels closer to the center.

The two-dimensional Gaussian function looks like this:

$$
G(x,y)=\frac{1}{2\pi\sigma^2}e^{-\frac{x^2+y^2}{2\sigma^2}}
$$

This function determines the weights of the kernel, which is then applied across the image. The idea is somewhat similar to what the CNN does, except we're determining the weights ourselves instead of having a model learn them.

The result is a smoother image with less noise, which is particularly useful for the next step.

There is a tradeoff here though, as too much blurring could get rid of actual details in a digit or cause strokes to blend together. I needed to get rid of noise without getting rid of the digit itself.

### 4.3. Otsu thresholding

Now that I had a grayscale image, I needed to actually distinguish what was handwriting and what wasn't.

The most obvious solution would be to pick an arbitrary value from 0 to 255 and make every pixel above that value white and every pixel below that value black.

This would work under _a_ lighting condition, but the second someone changes the lighting, the whole thing falls apart. A white piece of paper isn't necessarily going to be close to 255 depending on the environment.

Instead, I used Otsu thresholding to calculate a threshold from the distribution of pixel intensities.

Otsu's method tries to maximize the between-class variance for the foreground and background.

$$
\sigma_B^2(t)=w_0(t)w_1(t)[\mu_0(t)-\mu_1(t)]^2
$$

Where:

- $$t$$ is the candidate threshold.
- $$w_0(t)$$ and $$w_1(t)$$ are the proportions of pixels in each class.
- $$\mu_0(t)$$ and $$\mu_1(t)$$ are the mean pixel intensities of each class.

The optimal threshold is then:

$$
t^*=\operatorname*{arg\,max}_t \sigma_B^2(t)
$$

In other words, it picks the threshold that best separates the two groups of pixels.

I also inverted the resulting binary image because MNIST consists of white digits on black backgrounds, whereas most people write with black ink on white paper.

This worked better than a fixed threshold, but Otsu still picks one threshold for the whole image. The [later pipeline](https://github.com/abhirath-a/glyphnet/blob/23899b1/src/workers/vision.py) crops to a central guide box and uses adaptive Gaussian thresholding, which chooses a threshold locally to handle uneven lighting.

### 4.4. Morphological opening

Even after thresholding, there were still some pixels that weren't necessarily part of the digit but were being interpreted as foreground pixels.

To compensate for this, I used morphological opening with a 3 × 3 kernel.

Morphological opening consists of two operations:

- **Erosion:** shrinks the foreground regions of an image.
- **Dilation:** expands the foreground regions of an image.

$$
A\circ B=(A\ominus B)\oplus B
$$

Here, $$A$$ is the binary image and $$B$$ is the structuring element.

Shrinking the foreground and then expanding it sounds like the two operations would cancel each other out.

However, if a region is small enough to completely disappear during erosion, there's nothing left for dilation to expand. This allows us to get rid of tiny groups of pixels while retaining larger features.

This also meant that I was making a pretty dangerous assumption: small features are irrelevant.

For digits this worked reasonably well, but this assumption would come back to haunt me when I started experimenting with letters.

### 4.5. Contour extraction

At this point, I had something that looked a lot more like an MNIST image. The only problem was that the digit could be practically anywhere in the image and could be practically any size.

I used OpenCV's contour detection to find the boundaries of foreground objects.

From the largest contour, I could calculate a bounding box consisting of four values:

$$
(x,y,w,h)
$$

Here, $$(x,y)$$ is the top-left corner of the box, and $$w$$ and $$h$$ are its width and height.

With NumPy, cropping the digit is as simple as:

```python
digit = image[y : y + h, x : x + w]
```

This got rid of the majority of the irrelevant space in the image, regardless of how big or small the handwriting was.

Unfortunately, this also meant that if my bounding box was wrong, pretty much everything after it would be wrong.

### 4.6. Resizing and centering

Now I had an isolated digit, but I still needed to fit it into a 28 × 28 image.

Stretching the crop to fill the square would be a bad idea. Imagine widening a handwritten 1 until it takes up as much space as a handwritten 8.

The proportions of the digit are themselves important features that the CNN uses to classify it.

Instead, I needed to scale both dimensions by the same factor and fill the remaining space with padding.

For an image with width $$w$$, height $$h$$, and a target longest side $$d$$, the scale factor is:

$$
s=\frac{d}{\max(w,h)}
$$

Giving us the new dimensions:

$$
w'=sw,\qquad h'=sh
$$

This allows us to resize the digit without absolutely destroying its proportions.

I fit the digit inside a 20 × 20 square, padded it to 28 × 28 with black pixels, and scaled pixel values to the same 0–1 range used in training. Finally, I converted the image into a PyTorch tensor. I now had something the model could actually read.

![Six stages of preprocessing the same digit: original, grayscale, Gaussian blur, Otsu thresholding plus opening, the largest contour's bounding box, and the final 28 × 28 model input.](/blog/glyphnet/preprocessing.png)

_The early Otsu pipeline, run on a crop of GlyphNet's built-in 6. The final 28 × 28 input is enlarged so you can see the pixels._

## 5. When the CV pipeline became the problem

One particularly annoying issue I encountered was that slightly slanted 6s would get classified as 5s.

Initially, I thought this was an issue with the model itself. Maybe the model wasn't big enough, maybe I hadn't trained it for enough epochs, etc.

The problem with this approach was that I was essentially debugging the model without even considering what the model was seeing.

There were now six different stages between me holding a digit up to a webcam and the model actually seeing it. Any one of these stages could've been responsible for the incorrect prediction.

A 6 held up to the webcam and a 6 fed into the model weren't necessarily the same thing.

### 5.1. Bounding boxes

One of the issues I ended up addressing was how I handled bounding boxes.

The bounding box is a rectangular representation of the space occupied by a digit, regardless of the actual orientation of that digit. For slanted handwriting, the geometric center of the bounding box isn't necessarily representative of where the actual strokes are concentrated.

This meant that even if the box was centered in the 28 × 28 image, the digit's strokes could still sit off-center.

I kept the bounding box for cropping, but added a second centering step: calculate the average position of the nonzero pixels and shift the whole digit toward the middle of the canvas. This moves the strokes without straightening them.

What I found particularly interesting about this was that I was able to improve the predictions without changing the model's weights at all.

I had spent a decent amount of time worrying about the architecture of the model, when in reality a relatively small change to the input could have a significant effect on its output.

![A tilted 6, its detected bounding box, the 28 × 28 input centered by the box, and the same input centered by its strokes.](/blog/glyphnet/slanted-six.png)

_A reconstruction using a tilted copy of the built-in 6. It shows the difference between the two centering methods, not the original webcam misclassification._

### 5.2. Making MNIST look like real life

Up until this point, practically everything I had done was an attempt to make the real world look like MNIST.

But why not also make MNIST look a little more like the real world?

Even if I had a practically perfect CV pipeline, there would still be differences between the images it produced and the images the model was trained on. Not everyone writes their digits straight, and there's only so much I could do with centering and cropping.

This pushed me towards data augmentation.

I used torchvision's `RandomAffine` during training to rotate digits by up to 15° in either direction, shift them by up to 10% of the image dimensions, and scale them to 80–120% of their original size. The idea was to introduce some of the variation the model would see on camera without collecting new training data.

A two-dimensional rotation around the origin by an angle $$\theta$$ can be written as:

$$
\begin{pmatrix}
x'\\
y'
\end{pmatrix}
=
\begin{pmatrix}
\cos\theta & -\sin\theta\\
\sin\theta & \cos\theta
\end{pmatrix}
\begin{pmatrix}
x\\
y
\end{pmatrix}
$$

Translation is even simpler:

$$
\begin{pmatrix}
x'\\
y'
\end{pmatrix}
=
\begin{pmatrix}
x\\
y
\end{pmatrix}
+
\begin{pmatrix}
t_x\\
t_y
\end{pmatrix}
$$

We can combine both transformations into a single affine transformation:

$$
\begin{pmatrix}
x'\\
y'
\end{pmatrix}
=
\begin{pmatrix}
\cos\theta & -\sin\theta\\
\sin\theta & \cos\theta
\end{pmatrix}
\begin{pmatrix}
x\\
y
\end{pmatrix}
+
\begin{pmatrix}
t_x\\
t_y
\end{pmatrix}
$$

Sampling a new transform each time a training image is loaded means the model sees slightly different versions of the same digit across epochs. The transform still has to preserve the label, though. Rotating a 6 by 180° and telling the model it's still a 6 probably isn't a great idea.

![An original MNIST 6 alongside three variants: rotated by 15 degrees, shifted two pixels, and scaled to 80 percent.](/blog/glyphnet/augmentation.png)

_Three examples of the changes `RandomAffine` can make. Each panel isolates one change; during training, the transform can combine them._

I was now approaching the distribution shift problem from two directions:

- Using OpenCV to reduce the differences between real-world images and MNIST.
- Using data augmentation to expose the model to some of the differences that I couldn't reliably eliminate with OpenCV.

Rather than expecting the CV pipeline to produce a perfect MNIST image every single time, I could make the model itself more tolerant of imperfections.

## 6. Beyond MNIST

At some point I also started experimenting with EMNIST, which is an extension of MNIST that includes handwritten letters.

In theory, this sounded pretty easy to implement. I already had a model that extracted features from handwriting, so why not change the number of output neurons, retrain it on EMNIST and have it classify letters too?

Turns out, I had made quite a few assumptions about what a character actually was.

Take the lowercase letter `i`, for example. It has two separate parts: the stem and the dot above it.

My preprocessing pipeline, which was primarily designed around digits, didn't necessarily account for this.

If I only considered the largest contour, the dot of the `i` wouldn't even make it into the bounding box.

Even if I considered multiple contours, morphological opening or an area filter could get rid of the dot before I got to that point.

The small features I had been actively trying to get rid of were now important parts of the character itself.

And this wasn't something that could be fixed by training a better model. The model couldn't magically recover the dot of an `i` that I had deleted three stages earlier.

A more generalized solution would have to consider the positions of multiple contours relative to one another and determine whether or not they constitute the same character.

The difficult part is distinguishing between a tiny speck of noise above a character and a tiny speck that is actually _part of_ the character.

This made extending GlyphNet beyond digits substantially less trivial than just changing the last layer of the CNN.

## 7. What I'd do differently

Although GlyphNet worked reasonably well for what I originally intended it to do, there are quite a few things I would change if I were to do this project again.

### 7.1. Actually testing the application

One of the bigger mistakes I made was not having a proper dataset to test the _entire_ application against.

MNIST test accuracy is useful for determining how good my model is at classifying MNIST digits. It tells me considerably less about how good GlyphNet is at classifying digits written on a piece of paper and held up to a webcam.

Throughout the project, I relied quite a bit on manually testing the application. If I encountered a digit that didn't work, I'd try to figure out why, make some changes and test it again.

The problem with this is that just because a change fixes one particular digit doesn't mean it improves the application as a whole.

For instance, if I changed the morphological kernel from 3 × 3 to 5 × 5, I might've fixed the particular digit that was bothering me while making the application substantially worse at recognizing thinner digits.

If I were to do this again, I'd collect a separate dataset consisting of images taken from an actual webcam under different conditions.

This would let me quantitatively compare changes to both the CV pipeline and the model.

A confusion matrix would've also been particularly useful here, since I could see whether the model consistently confused certain pairs of digits rather than relying on the handful of misclassifications I happened to encounter myself.

### 7.2. More data augmentation

Although I did introduce rotations and translations during training, there were quite a few other transformations I could've experimented with.

Perspective transformations would've been particularly interesting since a piece of paper isn't always going to be perfectly parallel to the webcam.

I could've also experimented with different stroke widths, levels of noise, scaling and variations in how the digit is positioned.

The important part would be having an actual dataset to determine whether these transformations helped, rather than adding a bunch of augmentations and assuming that they'd make the model better.

### 7.3. Better segmentation

The EMNIST experiment exposed a pretty fundamental limitation in the way I approached segmentation.

I would've liked to experiment more with grouping connected components, adaptive thresholding and different methods of extracting characters from images.

A lot of my preprocessing relied on assumptions about what the input would look like, which worked fine until I encountered an input that didn't follow those assumptions.

I don't necessarily think making the CNN bigger would solve most of these issues either.

At a certain point, trying to compensate for bad input with a bigger model is just working around a problem that could've been solved somewhere else.

## 8. Conclusion

I eventually wrapped everything in a PySide6 application so I could use the model without running a bunch of Python scripts.

![The original PySide6 desktop interface showing a handwritten 6 inside the camera guide, with a Capture button below.](/blog/glyphnet/pyside6.png)

_The PySide6 capture screen, recreated by running the [original desktop code](https://github.com/abhirath-a/glyphnet/tree/f12725c) with a built-in example in place of a live webcam feed._

I later moved GlyphNet to [Streamlit](https://glyphnet.streamlit.app/) so people could try it without installing a desktop app. The web app lets you inspect the processed input and compare all ten class scores. It also shows a Manim animation based on representative activations for the predicted digit, not the exact activations for your image.

![GlyphNet's Streamlit results page predicting an 8, with its confidence score, network animation, and a bar chart of all ten class probabilities.](/glyphnet.png)

[Try the Streamlit demo](https://glyphnet.streamlit.app/) or [browse the source on GitHub](https://github.com/abhirath-a/glyphnet).

GlyphNet was a pretty interesting project in retrospect because the hardest part of it was something that I hadn't even considered to be a problem when I started.

I knew that I'd have to train a CNN, and I knew that I'd have to make some sort of GUI, but I had practically no idea how much work would go into getting a single image from a webcam into a format that the CNN could understand.

What I thought was primarily an ML project ended up being just as much of a computer vision project.

Looking back at the entire pipeline, it's kind of funny how little of it is actually ML. Most of the code exists solely to get data into a format that a relatively small CNN can understand.

I also came to appreciate how misleading a model's test accuracy can be when you're trying to build something that actually interacts with the real world.

Having a good MNIST classifier and having a good handwriting recognition application are two very different things.

In the end, I probably learned more from trying to figure out why a 6 was being classified as a 5 than I did from training the CNN itself.
